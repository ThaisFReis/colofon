// Sponsored pool withdrawals against a fake chain: no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { createApiHandler } from "../src/api.ts";
import { ContractError } from "../src/chain.ts";
import { Db } from "../src/db.ts";
import { parsePoolWithdrawal, poolWithdrawArgs, sponsorPoolWithdraw } from "../src/pool.ts";
import { ATTEMPTS_PER_IP_PER_HOUR } from "../src/sponsor.ts";

const NOW = 1_800_000_000;
const recipient = Keypair.random().publicKey();
const body = (over: Record<string, unknown> = {}) => ({
  recipient, denom: "1000000000", note_root: "111", released_root: "222", nullifier: "12345678901234567890",
  proof: { a: "ab".repeat(96), b: "cd".repeat(192), c: "ef".repeat(96) },
  ...over,
});

function fakeKeeper(opts: { daily?: number; pool?: boolean; simulate?: () => Promise<any>; invoke?: () => Promise<any> } = {}) {
  const calls = { simulate: 0, invoke: 0, contract: "" };
  const db = new Db(":memory:");
  const keeper: any = {
    db,
    sponsorDailyStroops: BigInt(opts.daily ?? 5_000_000),
    artifacts: { current: { vault: { contractId: "CVAULT" }, ...(opts.pool === false ? {} : { pool: { contractId: "CPOOL" } }) } },
    chain: {
      simulate: async (id: string) => { calls.simulate++; calls.contract = id; return opts.simulate ? opts.simulate() : { minResourceFee: 900_000n }; },
      invoke: async () => { calls.invoke++; return opts.invoke ? opts.invoke() : { hash: "TX1", fee: "800000" }; },
    },
  };
  return { keeper, calls };
}
const status = async (p: Promise<unknown>) => p.then(() => 200, (e) => e.status ?? 500);

test("pool: validation rejects every malformed field before touching the chain", async () => {
  const FIELD = "52435875175126190479447740508185965837690552500527637822603658699938581184513";
  const bad: Record<string, unknown>[] = [
    { recipient: "nope" }, { recipient: 5 },
    { denom: "0" }, { denom: "-1" }, { denom: 100 }, { denom: "1e9" },
    { note_root: FIELD }, { released_root: "x" }, { nullifier: FIELD }, { nullifier: 7 },
    { proof: null }, { proof: { a: "ab".repeat(96), b: "cd".repeat(192) } },
    { proof: { a: "ab".repeat(96), b: "cd".repeat(192), c: "ef".repeat(96), d: "00" } },
    { plan_id: 3 }, // the route never takes a plan: it would undo the privacy of the proof
  ];
  for (const over of bad) {
    const { keeper, calls } = fakeKeeper();
    assert.equal(await status(sponsorPoolWithdraw(keeper, body(over), "1.2.3.4", NOW)), 400, JSON.stringify(over).slice(0, 80));
    assert.equal(calls.simulate + calls.invoke, 0);
  }
  assert.equal(parsePoolWithdrawal(body({ recipient: StrKey.encodeContract(Buffer.alloc(32, 1)) })).denom, 1_000_000_000n);
});

test("pool: the arguments are withdraw's: recipient, denom, note_root, released_root, nullifier, proof", () => {
  const args = poolWithdrawArgs(parsePoolWithdrawal(body())).map((a) => scValToNative(a));
  assert.equal(args.length, 6);
  assert.equal(args[0], recipient);
  assert.equal(args[1], 1_000_000_000n);
  assert.deepEqual([args[2], args[3], args[4]], [111n, 222n, 12345678901234567890n]);
  assert.deepEqual(Object.keys(args[5]).sort(), ["a", "b", "c"]);
});

test("pool: a valid withdrawal is simulated, sent once and charged to the shared budget", async () => {
  const { keeper, calls } = fakeKeeper();
  const r = await sponsorPoolWithdraw(keeper, body(), "1.2.3.4", NOW);
  assert.deepEqual(r, { tx_hash: "TX1", fee: "800000" });
  assert.equal(calls.contract, "CPOOL", "the pool id comes from the Caatinga artifacts");
  assert.equal(keeper.db.sponsorSpent("2027-01-15"), 800_000n);
  assert.equal(await status(sponsorPoolWithdraw(keeper, body(), "1.2.3.4", NOW)), 409, "one send per nullifier");
  assert.equal(calls.invoke, 1);
});

test("pool: contract rejections map to statuses and cost no fee", async () => {
  for (const [code, want] of [[412, 409], [414, 422], [410, 409], [413, 409], [402, 503], [415, 409]] as const) {
    const { keeper, calls } = fakeKeeper({ simulate: async () => { throw new ContractError(code, "x"); } });
    assert.equal(await status(sponsorPoolWithdraw(keeper, body(), "1.2.3.4", NOW)), want, `#${code}`);
    assert.equal(calls.invoke, 0);
  }
});

test("pool: off switch, missing pool, rate limit and budget", async () => {
  assert.equal(await status(sponsorPoolWithdraw(fakeKeeper({ daily: 0 }).keeper, body(), "1.2.3.4", NOW)), 503);
  assert.equal(await status(sponsorPoolWithdraw(fakeKeeper({ pool: false }).keeper, body(), "1.2.3.4", NOW)), 404);
  const { keeper } = fakeKeeper({ simulate: async () => { throw new ContractError(414, "x"); } });
  for (let i = 0; i < ATTEMPTS_PER_IP_PER_HOUR; i++) await status(sponsorPoolWithdraw(keeper, body(), "9.9.9.9", NOW));
  assert.equal(await status(sponsorPoolWithdraw(keeper, body(), "9.9.9.9", NOW)), 429);
  const tight = fakeKeeper({ daily: 100_000 });
  assert.equal(await status(sponsorPoolWithdraw(tight.keeper, body(), "1.2.3.4", NOW)), 429);
  assert.equal(tight.calls.invoke, 0);
});

test("pool: the keeper keeps neither the recipient nor the client address", async () => {
  const { keeper } = fakeKeeper();
  await sponsorPoolWithdraw(keeper, body(), "203.0.113.7", NOW);
  const dump = JSON.stringify({ actions: keeper.db.recentActions(), requests: (keeper.db as any).db.prepare("SELECT * FROM sponsor_requests").all() });
  assert.ok(!dump.includes(recipient), "recipient stored");
  assert.ok(!dump.includes("203.0.113.7"), "raw IP stored");
});

test("pool: POST /pool/withdraw is routed", async () => {
  const { keeper } = fakeKeeper();
  const handler = createApiHandler(keeper);
  const payload = JSON.stringify(body());
  let code = 0; let out = "";
  const req: any = {
    url: "/pool/withdraw", method: "POST", headers: {}, socket: { remoteAddress: "1.2.3.4" },
    on: (ev: string, fn: (...a: any[]) => void) => { if (ev === "data") fn(Buffer.from(payload)); if (ev === "end") fn(); return req; },
  };
  await handler(req, { writeHead: (c: number) => { code = c; }, end: (b: string) => { out = b; } });
  assert.equal(code, 200, out);
  assert.equal(JSON.parse(out).tx_hash, "TX1");
});
