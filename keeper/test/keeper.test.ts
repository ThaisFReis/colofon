import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, type PlanConfig, type PlanStatus } from "../src/keeper.ts";
import { ContractError, contractErrorCode, withRetry } from "../src/chain.ts";
import { Db } from "../src/db.ts";
import { Artifacts } from "../src/artifacts.ts";
import type { Log } from "../src/log.ts";

const silent: Log = { info() {}, warn() {}, error() {} };
const G = ["GA", "GB", "GC"];
const config: PlanConfig = { asset: "C", estate: null, guardians: G, threshold: 2, inactivity_secs: 100n, grace_secs: 50n };
const status = (s: Partial<PlanStatus>): PlanStatus => ({ state: 0, last_check_in: 1000n, grace_started: 0n, confirmations: [], ...s });

test("Active: espera até o prazo e então pede start_grace", () => {
  assert.equal(decide(status({}), config, 1099).action, undefined);
  const d = decide(status({}), config, 1100);
  assert.equal(d.action, "start_grace");
  assert.equal(d.marker, "1000"); // chave muda a cada check-in
});

test("Active: avisa o titular nos últimos 10% do prazo", () => {
  assert.equal(decide(status({}), config, 1080).notify, undefined);
  assert.equal(decide(status({}), config, 1095).notify, "owner_check_in_soon");
});

test("Grace: só executa com carência vencida e maioria", () => {
  const g = (c: string[]) => status({ state: 1, grace_started: 2000n, confirmations: c });
  assert.equal(decide(g(["GA", "GB"]), config, 2049).action, undefined);
  assert.equal(decide(g(["GA"]), config, 2050).action, undefined);
  assert.equal(decide(g(["GA"]), config, 2050).notify, "guardians_confirm");
  assert.equal(decide(g(["GA", "GX"]), config, 2050).action, undefined, "GX não é guardião");
  const d = decide(g(["GA", "GC"]), config, 2050);
  assert.equal(d.action, "execute");
  assert.equal(d.marker, "2000");
});

test("Executed e Revoked: nada a fazer", () => {
  assert.equal(decide(status({ state: 2 }), config, 9999).action, undefined);
  assert.equal(decide(status({ state: 3 }), config, 9999).action, undefined);
});

test("erro de contrato é extraído da mensagem do host", () => {
  assert.equal(contractErrorCode("HostError: Error(Contract, #305)"), 305);
  assert.equal(contractErrorCode("timeout"), undefined);
});

test("withRetry repete erro de rede e desiste depois de N tentativas", async () => {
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

test("withRetry não repete erro de contrato", async () => {
  let calls = 0;
  await assert.rejects(withRetry("x", async () => { calls++; throw new ContractError(304, "WrongState"); }, silent));
  assert.equal(calls, 1);
});

test("ação concluída ou em voo não é reenviada", () => {
  const db = new Db(":memory:");
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), true);
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), false, "em voo");
  db.finishAction("1:execute:2000", "done", { tx_hash: "abc" });
  assert.equal(db.claimAction("1:execute:2000", 1, "execute"), false, "concluída");
  // espera (TooEarly) e falha de rede podem ser tentadas de novo
  db.claimAction("1:start_grace:1000", 1, "start_grace");
  db.finishAction("1:start_grace:1000", "waiting");
  assert.equal(db.claimAction("1:start_grace:1000", 1, "start_grace"), true);
  assert.equal(db.action("1:start_grace:1000")!.attempts, 2);
});

test("eventos reprocessados não duplicam (id único) e plan_created registra o plano", () => {
  const db = new Db(":memory:");
  const ev = { id: "e1", ledger: 10, contractId: "C", name: "plan_created", planId: 7n, data: { owner: "GO" } };
  db.saveEvents([ev], "c1", "cursor");
  db.saveEvents([ev], "c1", "cursor");
  assert.equal(db.planEvents(7).length, 1);
  assert.deepEqual(db.openPlans(), [7]);
  assert.equal(db.get("cursor"), "c1");
});

test("artefatos: detecta upgrade (wasmHash) e troca de ID sem reiniciar", () => {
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
  // arquivo quebrado: mantém a versão anterior
  writeFileSync(path, "{");
  assert.deepEqual(a.reload(), []);
  assert.equal(a.current.trigger.contractId, "CT2");
});

test("invoke não reenvia uma transação já aceita quando a leitura do resultado falha", async () => {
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
      if (++polls === 1) throw new Error("socket hang up"); // falha depois do envio
      return { status: rpc.Api.GetTransactionStatus.SUCCESS, resultXdr: { feeCharged: () => 123n } };
    },
  };
  const res = await chain.invoke("CAJDHGOM7WDC76WTSBAYKJH3TFZCNQ6ZU66KQYBSEMC53IKQQ3RGD5CN", "bump", []);
  assert.equal(sends, 1, "um envio só");
  assert.equal(polls, 2);
  assert.deepEqual(res, { hash: "h1", fee: "123" });
});
