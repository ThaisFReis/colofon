// Crash and restart: the keeper process dies in the middle of a cycle, with
// the database on disk. Whatever the new process does, the plan must end up
// with exactly one start_grace and one execute on chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keeper, type PlanConfig, type PlanStatus } from "../src/keeper.ts";
import { ContractError } from "../src/chain.ts";
import { Db } from "../src/db.ts";
import type { Log } from "../src/log.ts";

const silent: Log = { info() {}, warn() {}, error() {} };
const config: PlanConfig = { asset: "C", destination: ["Designated"], guardians: ["GA", "GB"], threshold: 1, inactivity_secs: 100n, grace_secs: 50n, claim_window_secs: 500n };
const ref = (n: string) => ({ contractId: "C" + n, wasmHash: "h" + n });
const artifacts: any = { current: { registry: ref("R"), trigger: ref("T"), vault: ref("V") }, reload() {}, watch() {} };

/** A tiny ledger: state changes only when a call is accepted; a second start_grace is WrongState (#304), like the contract. */
function fakeChain(sent: string[], opts: { dieOn?: string } = {}) {
  const status: PlanStatus = { state: 0, last_check_in: 1n, grace_started: 0n, confirmations: [] };
  return {
    status,
    keypair: { publicKey: () => "GK" },
    rpcUrl: "fake",
    async latestLedger() { return 1; },
    async events() { return { events: [], cursor: "c", latestLedger: 1 }; },
    async read(_c: string, method: string) {
      if (method === "state") return status;
      if (method === "get_plan") return { owner: "GO", config };
      if (method === "plan_state") return { frozen: 0n, paid: 0n, released: false, released_at: 0n, swept: false };
      return null;
    },
    async invoke(_c: string, method: string) {
      if (opts.dieOn === method) throw new Error("PROCESS_KILLED"); // the process dies after sending, before it can record the result
      if (method === "start_grace") {
        if (status.state !== 0) throw new ContractError(304, "WrongState");
        status.state = 1; status.grace_started = 2n; status.confirmations = ["GA"];
      }
      if (method === "execute") {
        if (status.state !== 1) throw new ContractError(304, "WrongState");
        status.state = 2;
      }
      if (method === "start_grace" || method === "execute") sent.push(method);
      return { hash: "tx-" + method, fee: "100" };
    },
  } as any;
}

test("a restart after a crash mid-action never duplicates start_grace or execute", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "keeper-crash-")), "keeper.db");
  const sent: string[] = [];

  // Process 1: the transaction goes out, then the process is killed before finishAction.
  const chain = fakeChain(sent);
  const dying = Object.assign(Object.create(chain), { async invoke(c: string, m: string) { const r = await chain.invoke(c, m); if (m === "start_grace") throw new Error("PROCESS_KILLED"); return r; } });
  const db1 = new Db(path);
  const k1 = new Keeper(artifacts, dying, db1, silent, { bumpIntervalSecs: 86_400, seedPlans: [1] });
  await k1.tick();
  assert.deepEqual(sent, ["start_grace"], "the first process sent it once");
  assert.equal(db1.action("1:start_grace:1")?.status, "failed", "recorded as failed, not done: the keeper cannot know it landed");

  // Process 2 (restart, same database file): the chain already moved on, so it only asks for what is now due.
  const db2 = new Db(path);
  const k2 = new Keeper(artifacts, chain, db2, silent, { bumpIntervalSecs: 86_400, seedPlans: [1] });
  await k2.tick();
  assert.deepEqual(sent, ["start_grace", "execute"], "after the restart: one execute, no second start_grace");

  // Repeated cycles and a third restart change nothing.
  await k2.tick();
  await new Keeper(artifacts, chain, new Db(path), silent, { bumpIntervalSecs: 86_400, seedPlans: [1] }).tick();
  assert.deepEqual(sent, ["start_grace", "execute"]);
});

test("a stale in-flight record is retried and the contract's WrongState closes it without a second effect", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "keeper-stale-")), "keeper.db");
  const sent: string[] = [];
  const chain = fakeChain(sent);
  chain.status.state = 1; chain.status.grace_started = 2n; chain.status.confirmations = ["GA"]; // start_grace already landed
  const db = new Db(path);
  // The crashed process had reserved start_grace and was killed: the row is stuck in "pending", older than the in-flight window.
  db.claimAction("1:start_grace:1", 1, "start_grace");
  (db as any).db.prepare("UPDATE actions SET updated_at = ? WHERE key = ?").run(new Date(Date.now() - 10 * 60_000).toISOString(), "1:start_grace:1");
  assert.equal(db.claimAction("1:start_grace:1", 1, "start_grace"), true, "stale reservation can be retaken");
  db.finishAction("1:start_grace:1", "failed");
  const keeper = new Keeper(artifacts, chain, db, silent, { bumpIntervalSecs: 86_400, seedPlans: [1] });
  await keeper.tick();
  assert.equal(sent.filter((m) => m === "start_grace").length, 0, "the decision comes from chain state, so start_grace is not sent again");
});
