import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keeper, decide, sweepDue, type PlanConfig, type PlanStatus, type VaultState } from "../src/keeper.ts";
import { ContractError, contractErrorCode, withRetry } from "../src/chain.ts";
import { Db } from "../src/db.ts";
import { Artifacts } from "../src/artifacts.ts";
import type { Log } from "../src/log.ts";

const silent: Log = { info() {}, warn() {}, error() {} };
const G = ["GA", "GB", "GC"];
const config: PlanConfig = { asset: "C", destination: ["Designated"], guardians: G, threshold: 2, inactivity_secs: 100n, grace_secs: 50n, claim_window_secs: 500n };
const status = (s: Partial<PlanStatus>): PlanStatus => ({ state: 0, last_check_in: 1000n, grace_started: 0n, confirmations: [], ...s });

test("Active: waits until the deadline, then asks for start_grace", () => {
  assert.equal(decide(status({}), config, 1099).action, undefined);
  const d = decide(status({}), config, 1100);
  assert.equal(d.action, "start_grace");
  assert.equal(d.marker, "1000"); // key changes on every check-in
});

test("Active: warns the owner in the last 10% of the period", () => {
  assert.equal(decide(status({}), config, 1080).notify, undefined);
  assert.equal(decide(status({}), config, 1095).notify, "owner_check_in_soon");
});

test("Grace: executes only after the grace period with threshold met", () => {
  const g = (c: string[]) => status({ state: 1, grace_started: 2000n, confirmations: c });
  assert.equal(decide(g(["GA", "GB"]), config, 2049).action, undefined);
  assert.equal(decide(g(["GA"]), config, 2050).action, undefined);
  assert.equal(decide(g(["GA"]), config, 2050).notify, "guardians_confirm");
  assert.equal(decide(g(["GA", "GX"]), config, 2050).action, undefined, "GX is not a guardian");
  const d = decide(g(["GA", "GC"]), config, 2050);
  assert.equal(d.action, "execute");
  assert.equal(d.marker, "2000");
});

test("Executed and Revoked: nothing to do", () => {
  assert.equal(decide(status({ state: 2 }), config, 9999).action, undefined);
  assert.equal(decide(status({ state: 3 }), config, 9999).action, undefined);
});

test("contract error is extracted from the host message", () => {
  assert.equal(contractErrorCode("HostError: Error(Contract, #305)"), 305);
  assert.equal(contractErrorCode("timeout"), undefined);
});

test("withRetry retries network errors and gives up after N attempts", async () => {
  let calls = 0;
  const ok = await withRetry("x", async () => {
    if (++calls < 3) throw new Error("ECONNRESET");
    return "ok";
  }, silent, { attempts: 5, baseMs: 1, maxMs: 2 });
  assert.equal(ok, "ok");
  assert.equal(calls, 3);

  calls = 0;
  await assert.rejects(withRetry("x", async () => { calls++; throw new Error("down"); }, silent, { attempts: 4, baseMs: 1, maxMs: 2 }));
  assert.equal(calls, 4);
});

test("withRetry does not retry contract errors", async () => {
  let calls = 0;
  await assert.rejects(withRetry("x", async () => { calls++; throw new ContractError(304, "WrongState"); }, silent));
  assert.equal(calls, 1);
});

test("completed or in-flight action is not resent", () => {
  const db = new Db(":memory:");
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), true);
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), false, "in flight");
  db.finishAction("1:execute:2000", "done", { tx_hash: "abc" });
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), false, "completed");
  // waiting (TooEarly) and network failure can be retried
  db.claimAction("1:start_grace:1000", 1, "start_grace");
  db.finishAction("1:start_grace:1000", "waiting");
  assert.equal(db.claimAction("1:start_grace:1000", 1, "start_grace"), true);
  assert.equal(db.action("1:start_grace:1000")!.attempts, 2);
});

test("reprocessed events do not duplicate (unique id) and plan_created registers the plan", () => {
  const db = new Db(":memory:");
  const ev = { id: "e1", ledger: 10, contractId: "C", name: "plan_created", planId: 7n, data: { owner: "GO" } };
  db.saveEvents([ev], "c1", "cursor");
  db.saveEvents([ev], "c1", "cursor");
  assert.equal(db.planEvents(7).length, 1);
  assert.deepEqual(db.openPlans(), [7]);
  assert.equal(db.get("cursor"), "c1");
});

test("artifacts: detects upgrade (wasmHash) and ID change without restarting", () => {
  const dir = mkdtempSync(join(tmpdir(), "art-"));
  const path = join(dir, "caatinga.artifacts.json");
  const write = (trigger: { contractId: string; wasmHash: string }) =>
    writeFileSync(path, JSON.stringify({ networks: { testnet: { contracts: {
      registry: { contractId: "CR", wasmHash: "r1" }, vault: { contractId: "CV", wasmHash: "v1" }, trigger,
    } } } }));
  write({ contractId: "CT", wasmHash: "t1" });
  const a = new Artifacts(path, "testnet", silent);
  a.reload();
  write({ contractId: "CT", wasmHash: "t2" });
  assert.deepEqual(a.reload().map((c) => c.kind), ["wasm_upgraded"]);
  write({ contractId: "CT2", wasmHash: "t2" });
  assert.deepEqual(a.reload().map((c) => [c.kind, c.to]), [["contract_id_changed", "CT2"]]);
  assert.equal(a.current.trigger.contractId, "CT2");
  // broken file: keeps the previous version
  writeFileSync(path, "{");
  assert.deepEqual(a.reload(), []);
  assert.equal(a.current.trigger.contractId, "CT2");
});

test("invoke does not resend an accepted transaction when reading the result fails", async () => {
  const { Account, Keypair, Networks, rpc } = await import("@stellar/stellar-sdk");
  const { Chain } = await import("../src/chain.ts");
  const kp = Keypair.random();
  const chain = new Chain("https://example.invalid", Networks.TESTNET, kp, silent);
  let sends = 0;
  let polls = 0;
  (chain as any).server = {
    getAccount: async () => new Account(kp.publicKey(), "1"),
    prepareTransaction: async (tx: any) => tx,
    sendTransaction: async () => { sends++; return { status: "PENDING", hash: "h1" }; },
    pollTransaction: async () => {
      if (++polls === 1) throw new Error("socket hang up"); // failure after the send
      return { status: rpc.Api.GetTransactionStatus.SUCCESS, resultXdr: { feeCharged: () => 123n } };
    },
  };
  const res = await chain.invoke("CAJDHGOM7WDC76WTSBAYKJH3TFZCNQ6ZU66KQYBSEMC53IKQQ3RGD5CN", "bump", []);
  assert.equal(sends, 1, "a single send");
  assert.equal(polls, 2);
  assert.deepEqual(res, { hash: "h1", fee: "123" });
});

test("sweep is due only for heir plans with a rest after the claim window", () => {
  const heirs: PlanConfig = { ...config, destination: ["Heirs", 1n] };
  const vault: VaultState = { frozen: 100n, paid: 40n, released: true, released_at: 1000n, swept: false };
  assert.equal(sweepDue(heirs, vault, 1499), false);
  assert.equal(sweepDue(heirs, vault, 1500), true);
  assert.equal(sweepDue(config, vault, 1500), false);
  assert.equal(sweepDue(heirs, { ...vault, swept: true }, 1500), false);
  assert.equal(sweepDue(heirs, { ...vault, paid: 100n }, 1500), false);
  assert.equal(sweepDue(heirs, { ...vault, released: false }, 1500), false);
});

test("event index preserves transaction and timestamp metadata for the public timeline", () => {
  const db = new Db(":memory:");
  db.saveEvents([{ id: "event-1", ledger: 123, contractId: "C", name: "estate_proposed", planId: 12n, data: { account: "G" }, txHash: "a".repeat(64), closedAt: "2026-12-04T00:00:00Z" }], "cursor-1", "public-history");
  const row = db.planEvents(12)[0];
  assert.equal(row.tx_hash, "a".repeat(64));
  assert.equal(row.closed_at, "2026-12-04T00:00:00Z");
  assert.equal(db.get("public-history"), "cursor-1");
  db.saveEvents([{ id: "event-2", ledger: 124, contractId: "C", name: "checked_in", planId: 12n, data: {} }], "cursor-2", "public-history");
  assert.equal(db.planEvents(12)[1].tx_hash, null);
});

// The verifier has no bump(): the keeper renews it with the native extend operation when its TTL runs low.
function verifierKeeper(liveUntil: number, latest = 1_000) {
  const calls = { extend: [] as [string, number][], live: 0 };
  const chain: any = {
    latestLedger: async () => latest,
    contractLiveUntil: async () => { calls.live++; return liveUntil; },
    extendContract: async (id: string, to: number) => { calls.extend.push([id, to]); return { hash: "EXT", fee: "123" }; },
  };
  const artifacts: any = { current: { verifier: { contractId: "CVERIFIER" } } };
  const db = new Db(":memory:");
  return { keeper: new Keeper(artifacts, chain, db, silent, { bumpIntervalSecs: 86_400, seedPlans: [], verifierMinTtlLedgers: 500, verifierExtendToLedgers: 9_000 }), calls, db };
}

test("verifier: renewed when fewer ledgers than the minimum are left, once per bump interval", async () => {
  const { keeper, calls, db } = verifierKeeper(1_200); // 200 left < 500
  await keeper.maintainVerifier(1_800_000_000);
  assert.deepEqual(calls.extend, [["CVERIFIER", 9_000]]);
  await keeper.maintainVerifier(1_800_000_100); // same slot: not checked again
  assert.equal(calls.extend.length, 1);
  assert.equal(calls.live, 1);
  assert.ok(db.recentActions().some((a: any) => a.action === "verifier_ttl_check" && a.status === "done" && a.tx_hash === "EXT"));
  await keeper.maintainVerifier(1_800_000_000 + 86_400); // next slot: checked again
  assert.equal(calls.live, 2);
});

test("verifier: left alone while the TTL is comfortable, and a failed renewal is retried on the next tick", async () => {
  const ok = verifierKeeper(10_000); // 9,000 left
  await ok.keeper.maintainVerifier(1_800_000_000);
  assert.equal(ok.calls.extend.length, 0);

  const { keeper, calls } = verifierKeeper(1_200);
  let fail = true;
  (keeper as any).chain.extendContract = async (id: string, to: number) => { if (fail) throw new Error("rpc down"); calls.extend.push([id, to]); return { hash: "EXT", fee: "1" }; };
  await keeper.maintainVerifier(1_800_000_000);
  assert.equal(calls.extend.length, 0);
  fail = false;
  await keeper.maintainVerifier(1_800_000_010); // same slot, but the failed attempt may be repeated
  assert.equal(calls.extend.length, 1);
});
