// Status API against a fake chain: no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createApiHandler } from "../src/api.ts";
import { ContractError } from "../src/chain.ts";

const status = { state: 2, last_check_in: 1n, grace_started: 2n, confirmations: ["GA"] };
const config = {
  asset: "C", destination: ["Heirs", 123456789n], guardians: ["GA"], threshold: 1,
  inactivity_secs: 100n, grace_secs: 50n, claim_window_secs: 500n,
};
const reads: Record<string, unknown> = {
  state: status,
  get_plan: { owner: "GOWNER", config },
  plan_state: { frozen: 10n, paid: 0n },
  estate_of: ["GESTATE", Buffer.alloc(32, 7)],
  estate_proposal: { account: "GESTATE", doc_hash: Buffer.alloc(32, 7), approvals: ["GA"], ready_at: 9n },
};

async function get(path: string, read: (method: string) => unknown) {
  const keeper: any = {
    artifacts: { current: { registry: {}, trigger: {}, vault: {} } },
    chain: { read: async (_id: string, method: string) => read(method) },
  };
  let code = 0;
  let headers: Record<string, string> = {};
  let text = "";
  await createApiHandler(keeper)({ method: "GET", url: path }, {
    writeHead(status, nextHeaders) { code = status; headers = nextHeaders; },
    end(body) { text = body; },
  });
  return { code, cors: headers["access-control-allow-origin"], text };
}

test("api: a plan carries the estate account and proposal, with CORS and without the heirs root", async () => {
  const res = await get("/plans/1", (m) => reads[m]);
  assert.equal(res.code, 200);
  assert.equal(res.cors, "*");
  const body = JSON.parse(res.text);
  assert.deepEqual(body.estate, { account: "GESTATE", doc_hash: "07".repeat(32) });
  assert.equal(body.estate_proposal.doc_hash, "07".repeat(32));
  assert.deepEqual(body.config.destination, ["Heirs"]);
  assert.ok(!res.text.includes("123456789"));
});

test("api: no designation yet is null", async () => {
  const res = await get("/plans/1", (m) => (m.startsWith("estate") ? null : reads[m]));
  const body = JSON.parse(res.text);
  assert.equal(body.estate, null);
  assert.equal(body.estate_proposal, null);
});

test("api: unknown plan is 404, network failure is 502", async () => {
  const missing = await get("/plans/99", () => { throw new ContractError(202, "get_plan: #202"); });
  assert.equal(missing.code, 404);
  assert.equal(missing.cors, "*");
  const down = await get("/plans/1", () => { throw new Error("fetch failed"); });
  assert.equal(down.code, 502);
});


test("api: invalid IDs and suffixes never read a contract", async () => {
  for (const path of ["/plans/1.5", "/plans/01", "/plans/9007199254740993", "/plans/1/unexpected", "/plans/1/events/extra"]) {
    let calls = 0;
    const result = await get(path, () => { calls++; });
    assert.ok(result.code === 400 || result.code === 404);
    assert.equal(calls, 0);
  }
});
