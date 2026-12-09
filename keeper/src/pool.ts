// Sponsored withdrawals from the shielded pool (POST /pool/withdraw). The heir sends a `note_withdraw` proof and
// the keeper pays the fee of `pool.withdraw`, so the heir needs no XLM and the receiving account signs nothing.
// Safe for the same reason as sponsored claims (sponsor.ts): the call needs no signature and the proof binds the
// recipient, so the keeper can only pay the account the proof was made for.
//
// Privacy: the request carries no plan id, and the keeper stores neither the recipient nor the client address.
// What it keeps: the HMAC of the client address for an hour (rate limit, shared with sponsored claims) and the
// nullifier with the tx hash (both are public on the ledger anyway).
// Abuse model, as in sponsor.ts: simulate first, rate limit per client, daily fee budget, one send per nullifier.
import { Address, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { ContractError } from "./chain.ts";
import type { Keeper } from "./keeper.ts";
import { NoticeError } from "./notices.ts";
import { ATTEMPTS_PER_IP_PER_HOUR, ipHash } from "./sponsor.ts";

/** BLS12-381 scalar field order: roots and nullifiers above it are refused before any RPC call. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
const G1_HEX = 192;
const G2_HEX = 384;
const BASE_FEE_STROOPS = 100n;
/** Plan id recorded for pool requests in the shared rate-limit table: the pool route has no plan. */
export const POOL_PLAN_ID = 0;

/** Pool errors mapped to a status (contracts/pool/src/lib.rs, 401+). */
const POOL_REJECTIONS: Record<number, [number, string]> = {
  402: [503, "the pool is paused"],
  403: [422, "invalid denomination"],
  410: [409, "unknown root: rebuild the proof against a recent root"],
  411: [422, "the nullifier is not in canonical form"],
  412: [409, "this note was already withdrawn (nullifier used)"],
  413: [409, "this note is frozen by a court order"],
  414: [422, "the proof was rejected by the pool"],
  415: [409, "the pool balance does not cover this note right now: try again later"],
};

export type PoolWithdrawal = {
  recipient: string;
  denom: bigint;
  noteRoot: bigint;
  releasedRoot: bigint;
  nullifier: bigint;
  proof: { a: Uint8Array; b: Uint8Array; c: Uint8Array };
};

const field = (v: unknown, what: string): bigint => {
  if (typeof v !== "string" || !/^\d{1,100}$/.test(v) || BigInt(v) >= FIELD) throw new NoticeError(400, `invalid ${what}`);
  return BigInt(v);
};
const hexBytes = (value: unknown, hexLen: number, what: string): Uint8Array => {
  if (typeof value !== "string" || value.length !== hexLen || !/^[0-9a-f]+$/i.test(value)) throw new NoticeError(400, `invalid ${what}`);
  return Uint8Array.from(Buffer.from(value, "hex"));
};

/** Strict validation of the request body. Throws NoticeError(400). */
export function parsePoolWithdrawal(body: any): PoolWithdrawal {
  const { recipient, denom, note_root, released_root, nullifier, proof } = body ?? {};
  for (const k of Object.keys(body ?? {})) {
    if (!["recipient", "denom", "note_root", "released_root", "nullifier", "proof"].includes(k)) throw new NoticeError(400, `unexpected field ${k}`);
  }
  if (typeof recipient !== "string" || !(StrKey.isValidEd25519PublicKey(recipient) || StrKey.isValidContract(recipient))) throw new NoticeError(400, "invalid recipient: a G or C address is required");
  if (typeof denom !== "string" || !/^[1-9]\d{0,30}$/.test(denom)) throw new NoticeError(400, "invalid denom");
  if (!proof || typeof proof !== "object" || Array.isArray(proof)) throw new NoticeError(400, "invalid proof");
  for (const k of Object.keys(proof)) if (!["a", "b", "c"].includes(k)) throw new NoticeError(400, "invalid proof");
  return {
    recipient,
    denom: BigInt(denom),
    noteRoot: field(note_root, "note_root"),
    releasedRoot: field(released_root, "released_root"),
    nullifier: field(nullifier, "nullifier"),
    proof: { a: hexBytes(proof.a, G1_HEX, "proof.a"), b: hexBytes(proof.b, G2_HEX, "proof.b"), c: hexBytes(proof.c, G1_HEX, "proof.c") },
  };
}

/** The arguments of pool.withdraw. */
export function poolWithdrawArgs(w: PoolWithdrawal): xdr.ScVal[] {
  const point = (key: "a" | "b" | "c") => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: nativeToScVal(w.proof[key], { type: "bytes" }) });
  return [
    new Address(w.recipient).toScVal(),
    nativeToScVal(w.denom, { type: "i128" }),
    nativeToScVal(w.noteRoot, { type: "u256" }),
    nativeToScVal(w.releasedRoot, { type: "u256" }),
    nativeToScVal(w.nullifier, { type: "u256" }),
    xdr.ScVal.scvMap([point("a"), point("b"), point("c")]),
  ];
}

const utcDay = (now: number) => new Date(now * 1000).toISOString().slice(0, 10);

/**
 * Submits `pool.withdraw` and pays the fee from the keeper's daily sponsorship budget (shared with claims).
 * Status codes: 400 invalid body, 404 no pool on this network, 409 spent / frozen / stale root,
 * 422 rejected proof, 429 rate limit or budget, 502 network failure, 503 route off or pool paused.
 */
export async function sponsorPoolWithdraw(keeper: Keeper, body: any, ip: string, now = Math.floor(Date.now() / 1000)): Promise<{ tx_hash: string; fee: string }> {
  const daily = keeper.sponsorDailyStroops;
  if (daily <= 0n) throw new NoticeError(503, "sponsored withdrawals are off on this keeper: withdraw with your own wallet");
  const pool = (keeper.artifacts.current as any).pool?.contractId as string | undefined;
  if (!pool) throw new NoticeError(404, "no shielded pool is deployed on this network");
  const w = parsePoolWithdrawal(body);

  const who = ipHash(keeper.db, ip);
  if (keeper.db.countSponsorRequests("ip_hash", who, now - 3600) >= ATTEMPTS_PER_IP_PER_HOUR) throw new NoticeError(429, "RATE_LIMITED: too many attempts from this address, try again in an hour");
  keeper.db.logSponsorRequest(now, who, POOL_PLAN_ID);

  const args = poolWithdrawArgs(w);
  const reject = (err: ContractError) => {
    const known = POOL_REJECTIONS[err.code];
    return new NoticeError(known?.[0] ?? 422, known?.[1] ?? `the pool rejected the withdrawal (#${err.code})`);
  };

  let estimate: bigint;
  try {
    estimate = (await keeper.chain.simulate(pool, "withdraw", args)).minResourceFee + BASE_FEE_STROOPS;
  } catch (err) {
    if (err instanceof ContractError) throw reject(err);
    throw new NoticeError(502, "could not check the withdrawal against the network, nothing was charged: try again");
  }

  const key = `pool:withdraw:${w.nullifier}`;
  if (!keeper.db.claimAction(key, POOL_PLAN_ID, "pool_withdraw_sponsored")) throw new NoticeError(409, "this note is already being withdrawn or was withdrawn");

  const day = utcDay(now);
  const spent = keeper.db.sponsorSpent(day);
  if (spent + estimate > daily) {
    keeper.db.finishAction(key, "waiting", { error: "FEE_LIMIT_EXCEEDED" });
    throw new NoticeError(429, "FEE_LIMIT_EXCEEDED: the keeper's daily sponsorship budget is used up. Withdraw with your own wallet, or try again tomorrow. The note stays yours.");
  }
  keeper.db.setSponsorSpent(day, spent + estimate);

  try {
    const res = await keeper.chain.invoke(pool, "withdraw", args);
    if (/^\d+$/.test(res.fee)) keeper.db.setSponsorSpent(day, keeper.db.sponsorSpent(day) - estimate + BigInt(res.fee));
    keeper.db.finishAction(key, "done", { tx_hash: res.hash, fee: res.fee });
    return { tx_hash: res.hash, fee: res.fee };
  } catch (err) {
    keeper.db.finishAction(key, "failed", { error: String((err as any)?.message ?? err) });
    if (err instanceof ContractError) throw reject(err);
    throw new NoticeError(502, "the network did not confirm the withdrawal: check the note before trying again");
  }
}
