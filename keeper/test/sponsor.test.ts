// Sponsored heir claims against a fake chain: no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { createApiHandler } from "../src/api.ts";
import { ContractError } from "../src/chain.ts";
import { Db } from "../src/db.ts";
import { ATTEMPTS_PER_IP_PER_HOUR, claimZkArgs, ipHash, parseSponsoredClaim, sponsorClaim } from "../src/sponsor.ts";

const NOW = 1_800_000_000;
const recipient = Keypair.random().publicKey();
const body = (over: Record<string, unknown> = {}) => ({
  recipient, bps: 2500, nullifier: "12345678901234567890",
  proof: { a: "ab".repeat(96), b: "cd".repeat(192), c: "ef".repeat(96) },
  ...over,
});

function fakeKeeper(opts: { daily?: number; simulate?: () => Promise<any>; invoke?: () => Promise<any> } = {}) {
  const calls = { simulate: 0, invoke: 0 };
  const db = new Db(":memory:");
  db.addPlan(3); // the keeper follows plan 3
  const keeper: any = {
    db,
    sponsorDailyStroops: BigInt(opts.daily ?? 5_000_000),
    artifacts: { current: { vault: { contractId: "CVAULT" } } },
    chain: {
      simulate: async () => { calls.simulate++; return opts.simulate ? opts.simulate() : { minResourceFee: 800_000n }; },
      invoke: async () => { calls.invoke++; return opts.invoke ? opts.invoke() : { hash: "TX1", fee: "700000" }; },
    },
  };
  return { keeper, calls };
}
const status = async (p: Promise<unknown>) => p.then(() => 200, (e) => e.status ?? 500);

test("sponsor: validation rejects every malformed field before touching the chain", async () => {
  const bad: Record<string, unknown>[] = [
    { recipient: "not-an-address" }, { recipient: undefined }, { recipient: 5 },
    { bps: 0 }, { bps: 10_001 }, { bps: 1.5 }, { bps: "2500" },
    { nullifier: "-1" }, { nullifier: "0x10" }, { nullifier: "1".repeat(101) }, { nullifier: "9".repeat(80) }, { nullifier: 7 },
    { proof: null }, { proof: [] }, { proof: { a: "ab".repeat(96), b: "cd".repeat(192) } },
    { proof: { a: "ab".repeat(95), b: "cd".repeat(192), c: "ef".repeat(96) } },
    { proof: { a: "zz".repeat(96), b: "cd".repeat(192), c: "ef".repeat(96) } },
    { proof: { a: "ab".repeat(96), b: "cd".repeat(192), c: "ef".repeat(96), extra: "00" } },
  ];
  for (const over of bad) {
    const { keeper, calls } = fakeKeeper();
    assert.equal(await status(sponsorClaim(keeper, 1, body(over), "1.2.3.4", NOW)), 400, JSON.stringify(over).slice(0, 80));
    assert.equal(calls.simulate + calls.invoke, 0);
  }
  assert.equal(parseSponsoredClaim(body()).bps, 2500);
  assert.equal(parseSponsoredClaim(body({ recipient: StrKey.encodeContract(Buffer.alloc(32, 1)) })).bps, 2500); // a contract (Nido smart account) address is accepted
});

test("sponsor: the arguments are claim_zk's: plan, recipient, bps, nullifier, proof map a/b/c", () => {
  const args = claimZkArgs(7, parseSponsoredClaim(body()));
  assert.equal(args.length, 5);
  const [plan, to, bps, nullifier, proof] = args.map((a) => scValToNative(a));
  assert.equal(plan, 7n);
  assert.equal(to, recipient);
  assert.equal(bps, 2500);
  assert.equal(nullifier, 12345678901234567890n);
  assert.deepEqual(Object.keys(proof as object), ["a", "b", "c"]);
  assert.equal((proof as any).a.length, 96);
  assert.equal((proof as any).b.length, 192);
});

test("sponsor: a valid claim is simulated, sent once and journalled in the actions", async () => {
  const { keeper, calls } = fakeKeeper();
  const r = await sponsorClaim(keeper, 3, body(), "1.2.3.4", NOW);
  assert.deepEqual(r, { tx_hash: "TX1", fee: "700000" });
  assert.deepEqual(calls, { simulate: 1, invoke: 1 });
  const row = keeper.db.recentActions().find((a: any) => a.action === "claim_zk_sponsored");
  assert.ok(row && row.status === "done" && row.plan_id === 3 && row.tx_hash === "TX1" && row.fee === "700000");
  // The reservation was replaced by the real fee.
  assert.equal(keeper.db.sponsorSpent("2027-01-15"), 700000n);
});

test("sponsor: a simulation failure is not charged and never sent", async () => {
  const { keeper, calls } = fakeKeeper({ simulate: async () => { throw new ContractError(110, "claim_zk: #110"); } });
  assert.equal(await status(sponsorClaim(keeper, 3, body(), "1.2.3.4", NOW)), 422);
  assert.equal(calls.invoke, 0);
  assert.equal(keeper.db.sponsorSpent("2027-01-15"), 0n);
  assert.equal(keeper.db.recentActions().filter((a: any) => a.action === "claim_zk_sponsored").length, 0);
  // An unknown plan is 404 and an RPC failure is 502; neither charges.
  const missing = fakeKeeper({ simulate: async () => { throw new ContractError(202, "x"); } });
  assert.equal(await status(sponsorClaim(missing.keeper, 3, body(), "1.2.3.4", NOW)), 404);
  const down = fakeKeeper({ simulate: async () => { throw new Error("fetch failed"); } });
  assert.equal(await status(sponsorClaim(down.keeper, 3, body(), "1.2.3.4", NOW)), 502);
  assert.equal(down.calls.invoke, 0);
});

test("sponsor: a nullifier is sent once, and a used one is refused by the simulation", async () => {
  const { keeper, calls } = fakeKeeper();
  await sponsorClaim(keeper, 3, body(), "1.2.3.4", NOW);
  assert.equal(await status(sponsorClaim(keeper, 3, body(), "5.6.7.8", NOW)), 409);
  assert.equal(calls.invoke, 1);
  const used = fakeKeeper({ simulate: async () => { throw new ContractError(109, "claim_zk: #109"); } });
  assert.equal(await status(sponsorClaim(used.keeper, 3, body({ nullifier: "99" }), "1.2.3.4", NOW)), 409);
  assert.equal(used.calls.invoke, 0);
});

test("sponsor: the daily budget stops the route with FEE_LIMIT_EXCEEDED, and the next day it works again", async () => {
  const { keeper, calls } = fakeKeeper({ daily: 1_000_000 });
  await sponsorClaim(keeper, 3, body({ nullifier: "1" }), "1.1.1.1", NOW); // spends 700000
  await assert.rejects(sponsorClaim(keeper, 3, body({ nullifier: "2" }), "2.2.2.2", NOW), (e: any) => e.status === 429 && /FEE_LIMIT_EXCEEDED/.test(e.message) && /own wallet/.test(e.message));
  assert.equal(calls.invoke, 1);
  // The refused claim can be retried: it was only parked as waiting.
  await sponsorClaim(keeper, 3, body({ nullifier: "2" }), "2.2.2.2", NOW + 86_400);
  assert.equal(calls.invoke, 2);
});

test("sponsor: concurrent requests cannot overspend the budget", async () => {
  const { keeper, calls } = fakeKeeper({ daily: 1_000_000, invoke: () => new Promise((r) => setTimeout(() => r({ hash: "T", fee: "?" }), 20)) });
  const out = await Promise.all([1, 2, 3].map((n) => status(sponsorClaim(keeper, 3, body({ nullifier: String(n) }), `9.9.9.${n}`, NOW))));
  assert.equal(out.filter((s) => s === 200).length, 1);
  assert.equal(calls.invoke, 1);
});

test("sponsor: budget 0 switches the route off, and rate limits count attempts per client and per plan", async () => {
  const off = fakeKeeper({ daily: 0 });
  assert.equal(await status(sponsorClaim(off.keeper, 3, body(), "1.2.3.4", NOW)), 503);
  assert.equal(off.calls.simulate, 0);
  const { keeper, calls } = fakeKeeper({ simulate: async () => { throw new ContractError(110, "x"); } });
  for (let i = 0; i < ATTEMPTS_PER_IP_PER_HOUR; i++) assert.equal(await status(sponsorClaim(keeper, 3, body({ nullifier: String(i + 1) }), "1.2.3.4", NOW)), 422);
  assert.equal(await status(sponsorClaim(keeper, 3, body({ nullifier: "500" }), "1.2.3.4", NOW)), 429);
  assert.equal(calls.simulate, ATTEMPTS_PER_IP_PER_HOUR); // the throttled attempt never reached the network
  assert.equal(await status(sponsorClaim(keeper, 3, body({ nullifier: "501" }), "4.4.4.4", NOW)), 422); // another client is unaffected
  assert.equal(await status(sponsorClaim(keeper, 3, body({ nullifier: "502" }), "1.2.3.4", NOW + 3601)), 422); // the window moves
});

test("api: POST /plans/:id/claim-zk answers 200 with the transaction, 400/429 as errors, and /sponsor shows the budget", async () => {
  const { keeper } = fakeKeeper();
  const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}, trust = false) => {
    let code = 0, text = "";
    const req: any = { method, url, headers, socket: { remoteAddress: "10.0.0.1" }, on(ev: string, fn: (d?: any) => void) { if (ev === "data" && payload !== undefined) fn(Buffer.from(JSON.stringify(payload))); if (ev === "end") fn(); return this; } };
    await createApiHandler(keeper, "*", trust)(req, { writeHead(c: number) { code = c; }, end(b: string) { text = b; } });
    return { code, body: JSON.parse(text) };
  };
  const ok = await call("POST", "/plans/3/claim-zk", body());
  assert.equal(ok.code, 200);
  assert.equal(ok.body.tx_hash, "TX1");
  assert.equal((await call("POST", "/plans/3/claim-zk", body({ bps: 0 }))).code, 400);
  assert.equal((await call("POST", "/plans/3/claim-zk/extra", body())).code, 404);
  const s = await call("GET", "/sponsor");
  assert.equal(s.body.enabled, true);
  assert.equal(s.body.daily_budget_stroops, "5000000");
  // X-Forwarded-For is ignored unless the keeper is told it sits behind a proxy.
  for (let i = 0; i < ATTEMPTS_PER_IP_PER_HOUR; i++) await call("POST", "/plans/3/claim-zk", body({ nullifier: String(1000 + i) }), { "x-forwarded-for": `7.7.7.${i}` });
  assert.equal((await call("POST", "/plans/3/claim-zk", body({ nullifier: "2000" }), { "x-forwarded-for": "8.8.8.8" })).code, 429);
});

test("sponsor: a plan the keeper does not follow is refused before the per-plan limit, so rotating plan ids only hits the per-client limit", async () => {
  const { keeper, calls } = fakeKeeper();
  for (let i = 0; i < ATTEMPTS_PER_IP_PER_HOUR; i++) assert.equal(await status(sponsorClaim(keeper, 100 + i, body({ nullifier: String(i + 1) }), "1.2.3.4", NOW)), 404);
  assert.equal(await status(sponsorClaim(keeper, 200, body(), "1.2.3.4", NOW)), 429);
  assert.equal(calls.simulate, 0, "an unknown plan never reaches the network");
  assert.equal(keeper.db.countSponsorRequests("plan_id", 3, NOW - 3600), 0, "and does not use up the quota of a real plan");
});

test("sponsor: the client pseudonym is an HMAC under a per-keeper secret, stable for one keeper and unrelated to a plain hash", () => {
  const a = new Db(":memory:"), b = new Db(":memory:");
  assert.equal(ipHash(a, "1.2.3.4"), ipHash(a, "1.2.3.4"));
  assert.notEqual(ipHash(a, "1.2.3.4"), ipHash(a, "1.2.3.5"));
  assert.notEqual(ipHash(a, "1.2.3.4"), ipHash(b, "1.2.3.4"), "another keeper, another secret");
  const plain = createHash("sha256").update("1.2.3.4").digest("hex").slice(0, 16);
  assert.notEqual(ipHash(a, "1.2.3.4"), plain, "not the unsalted sha256 that can be brute-forced");
});
