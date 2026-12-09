// Sponsored heir claims ("gasless heir"). An heir with no XLM sends the proof to the keeper, which pays the fee
// of `vault.claim_zk`. This is safe because the call needs no signature: the proof binds the recipient (the
// vault checks sha256(recipient) against a public signal), so whoever submits it can only pay the account the
// proof was made for. The keeper never sees a secret: the request carries the Groth16 proof and its public
// values, nothing else.
//
// Abuse model: the only thing an attacker can spend is the keeper's fee, so the route
//   1. simulates first and refuses anything the vault would reject (an invalid proof costs RPC time, never a fee);
//   2. is rate limited per client and per plan (attempts, valid or not);
//   3. stops at a daily fee budget (KEEPER_SPONSOR_DAILY_STROOPS, 0 switches the route off);
//   4. sends each nullifier once.
// The shape of the request is the output of scripts/claim-args.mjs plus the recipient; the ScVal encoding is
// the one the web app uses for the same call (app/src/claim.ts `claimArgs`).
import { createHmac, randomBytes } from "node:crypto";
import { Address, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { ContractError, u64 } from "./chain.ts";
import type { Db } from "./db.ts";
import type { Keeper } from "./keeper.ts";
import { NoticeError } from "./notices.ts";

/** BLS12-381 scalar field order: the vault only accepts nullifiers below it. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
/** Hex lengths of the proof points in the Soroban host format: G1 = 96 bytes, G2 = 192 bytes. */
const G1_HEX = 192;
const G2_HEX = 384;
const BASE_FEE_STROOPS = 100n;

export const ATTEMPTS_PER_IP_PER_HOUR = 10;
export const ATTEMPTS_PER_PLAN_PER_HOUR = 30;

/** Vault errors mapped to a status. 109 NullifierUsed, 110 InvalidProof, 115 NothingToClaim, 106..119 are state errors. */
const VAULT_REJECTIONS: Record<number, [number, string]> = {
  107: [409, "the plan has not been released yet"],
  109: [409, "this share was already claimed (nullifier used)"],
  110: [422, "the proof was rejected by the vault"],
  108: [422, "invalid share"],
  112: [422, "the nullifier is not in canonical form"],
  113: [409, "this plan pays an estate account, not heirs"],
  117: [409, "the claim window is closed"],
};

export type SponsoredClaim = {
  recipient: string;
  bps: number;
  nullifier: bigint;
  proof: { a: Uint8Array; b: Uint8Array; c: Uint8Array };
};

const hexBytes = (value: unknown, hexLen: number, what: string): Uint8Array => {
  if (typeof value !== "string" || value.length !== hexLen || !/^[0-9a-f]+$/i.test(value)) throw new NoticeError(400, `invalid ${what}`);
  return Uint8Array.from(Buffer.from(value, "hex"));
};

/** Strict validation of the request body. Throws NoticeError(400). */
export function parseSponsoredClaim(body: any): SponsoredClaim {
  const { recipient, bps, nullifier, proof } = body ?? {};
  if (typeof recipient !== "string" || !(StrKey.isValidEd25519PublicKey(recipient) || StrKey.isValidContract(recipient))) throw new NoticeError(400, "invalid recipient: a G or C address is required");
  if (!Number.isInteger(bps) || bps < 1 || bps > 10_000) throw new NoticeError(400, "invalid bps: an integer from 1 to 10000 is required");
  if (typeof nullifier !== "string" || !/^\d{1,100}$/.test(nullifier) || BigInt(nullifier) >= FIELD) throw new NoticeError(400, "invalid nullifier");
  if (!proof || typeof proof !== "object" || Array.isArray(proof)) throw new NoticeError(400, "invalid proof");
  for (const k of Object.keys(proof)) if (!["a", "b", "c"].includes(k)) throw new NoticeError(400, "invalid proof");
  return {
    recipient, bps, nullifier: BigInt(nullifier),
    proof: { a: hexBytes(proof.a, G1_HEX, "proof.a"), b: hexBytes(proof.b, G2_HEX, "proof.b"), c: hexBytes(proof.c, G1_HEX, "proof.c") },
  };
}

/** The arguments of vault.claim_zk, encoded as in app/src/claim.ts. */
export function claimZkArgs(planId: number, c: SponsoredClaim): xdr.ScVal[] {
  const field = (key: "a" | "b" | "c") => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: nativeToScVal(c.proof[key], { type: "bytes" }) });
  return [
    u64(planId),
    new Address(c.recipient).toScVal(),
    nativeToScVal(c.bps, { type: "u32" }),
    nativeToScVal(c.nullifier, { type: "u256" }),
    xdr.ScVal.scvMap([field("a"), field("b"), field("c")]),
  ];
}

const utcDay = (now: number) => new Date(now * 1000).toISOString().slice(0, 10);
const nextDayAt = (now: number) => new Date((Math.floor(now / 86_400) + 1) * 86_400 * 1000).toISOString().slice(11, 16) + " UTC";
/**
 * Pseudonym of a client address for the rate limit. It is an HMAC under a secret that never leaves this keeper's
 * database, so a leaked copy of the table cannot be reversed by trying every IPv4 address (a plain hash can).
 * The secret is generated once and kept in the keeper's key-value table.
 */
export function ipHash(db: Db, ip: string): string {
  let secret = db.get(IP_SECRET_KEY);
  if (!secret) { secret = randomBytes(32).toString("hex"); db.set(IP_SECRET_KEY, secret); }
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 16);
}
const IP_SECRET_KEY = "sponsor:ip-secret";

/** Current budget state, for GET /sponsor. */
export function sponsorStatus(keeper: Keeper, now = Math.floor(Date.now() / 1000)) {
  const daily = keeper.sponsorDailyStroops;
  const spent = keeper.db.sponsorSpent(utcDay(now));
  return { enabled: daily > 0n, daily_budget_stroops: daily.toString(), spent_today_stroops: spent.toString(), remaining_stroops: (daily > spent ? daily - spent : 0n).toString() };
}

/**
 * Submits `claim_zk` for an heir and pays the fee from the keeper's budget.
 * Status codes: 400 invalid body, 404 unknown plan, 409 already claimed / not claimable,
 * 422 the vault rejected the proof, 429 rate limit or budget, 502 the network failed (nothing was charged),
 * 503 the route is off on this keeper.
 */
export async function sponsorClaim(keeper: Keeper, planId: number, body: any, ip: string, now = Math.floor(Date.now() / 1000)): Promise<{ tx_hash: string; fee: string }> {
  const daily = keeper.sponsorDailyStroops;
  if (daily <= 0n) throw new NoticeError(503, "sponsored claims are off on this keeper: claim with your own wallet");
  const claim = parseSponsoredClaim(body);

  const who = ipHash(keeper.db, ip);
  const since = now - 3600;
  if (keeper.db.countSponsorRequests("ip_hash", who, since) >= ATTEMPTS_PER_IP_PER_HOUR) throw new NoticeError(429, "RATE_LIMITED: too many attempts from this address, try again in an hour");
  // A plan this keeper does not follow is refused before it counts against any plan, so changing the plan id on
  // every request cannot be used to dodge the per-plan limit: it only runs into the per-client one.
  if (!keeper.db.hasPlan(planId)) {
    keeper.db.logSponsorRequest(now, who, planId);
    throw new NoticeError(404, "plan not found");
  }
  if (keeper.db.countSponsorRequests("plan_id", planId, since) >= ATTEMPTS_PER_PLAN_PER_HOUR) throw new NoticeError(429, "RATE_LIMITED: too many sponsored attempts for this plan, try again in an hour");
  keeper.db.logSponsorRequest(now, who, planId);

  const c = keeper.artifacts.current;
  const args = claimZkArgs(planId, claim);

  // 1. Simulate first: whatever the vault would reject never costs a fee.
  let estimate: bigint;
  try {
    estimate = (await keeper.chain.simulate(c.vault.contractId, "claim_zk", args)).minResourceFee + BASE_FEE_STROOPS;
  } catch (err) {
    if (err instanceof ContractError) {
      if (err.code === 202 || err.code === 302) throw new NoticeError(404, "plan not found");
      const known = VAULT_REJECTIONS[err.code];
      throw new NoticeError(known?.[0] ?? 422, known?.[1] ?? `the vault rejected the claim (#${err.code})`);
    }
    throw new NoticeError(502, "could not check the claim against the network, nothing was charged: try again");
  }

  // 2. One send per nullifier. A failed send may be retried; a done or in-flight one may not.
  const key = `${planId}:claim_zk_sponsored:${claim.nullifier}`;
  if (!keeper.db.claimAction(key, planId, "claim_zk_sponsored")) throw new NoticeError(409, "this share is already being claimed or was claimed");

  // 3. Daily budget. The estimate is reserved before the send, so concurrent requests cannot overspend.
  const day = utcDay(now);
  const spent = keeper.db.sponsorSpent(day);
  if (spent + estimate > daily) {
    keeper.db.finishAction(key, "waiting", { error: "FEE_LIMIT_EXCEEDED" });
    throw new NoticeError(429, `FEE_LIMIT_EXCEEDED: the keeper's daily sponsorship budget is used up. Claim with your own wallet, or try again after ${nextDayAt(now)}. The claim is not lost: the share stays yours until the claim window closes.`);
  }
  keeper.db.setSponsorSpent(day, spent + estimate);

  try {
    const res = await keeper.chain.invoke(c.vault.contractId, "claim_zk", args);
    // Replace the reservation with the fee actually charged, when it is known.
    if (/^\d+$/.test(res.fee)) keeper.db.setSponsorSpent(day, keeper.db.sponsorSpent(day) - estimate + BigInt(res.fee));
    keeper.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
    return { tx_hash: res.hash, fee: res.fee };
  } catch (err) {
    // The reservation stays: a send that failed in the ledger may still have charged a fee.
    keeper.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
    if (err instanceof ContractError) {
      const known = VAULT_REJECTIONS[err.code];
      throw new NoticeError(known?.[0] ?? 422, known?.[1] ?? `the vault rejected the claim (#${err.code})`);
    }
    throw new NoticeError(502, "the network did not confirm the claim: check the plan before trying again");
  }
}
