// Notice contacts and death reports, with a real database and wallet signatures, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { createApiHandler } from "../src/api.ts";
import { Db } from "../src/db.ts";
import { contactMessage, NoticeError, confirmContact, reportDeath, saveContact } from "../src/notices.ts";

const owner = Keypair.random();
const guardian = Keypair.random();
const stranger = Keypair.random();
const NOW = 1_800_000_000;

function setup(state = 0, mail = true) {
  const sent: { to: string; subject: string; text: string }[] = [];
  const keeper: any = {
    db: new Db(":memory:"),
    mailer: mail ? async (m: any) => { sent.push(m); } : undefined,
    artifacts: { current: { registry: { contractId: "R" }, trigger: { contractId: "T" } } },
    chain: { read: async (_c: string, method: string) => method === "get_plan"
      ? { owner: owner.publicKey(), config: { guardians: [guardian.publicKey()] } } : { state } },
  };
  return { keeper, sent };
}
const sign = (who: Keypair, email: string, at = NOW, plan = 1) => ({
  address: who.publicKey(), email, signed_at: at,
  signature: Buffer.from(who.signMessage(contactMessage(plan, who.publicKey(), email, at))).toString("base64"),
});
const codeOf = (sent: any[]) => /: (\d{6})\n/.exec(sent.at(-1)!.text)![1];
const fails = async (p: Promise<unknown> | (() => unknown), status: number) => {
  try { await (typeof p === "function" ? p() : p); } catch (e) { assert.ok(e instanceof NoticeError, String(e)); assert.equal((e as NoticeError).status, status); return; }
  assert.fail("expected a refusal");
};

test("the owner proves the wallet and the mailbox, then gets the report", async () => {
  const { keeper, sent } = setup();
  await saveContact(keeper, 1, sign(owner, "dono@example.com"), NOW);
  assert.equal(sent.length, 1);
  assert.deepEqual(keeper.db.contactStatus(1), [{ role: "owner", address: owner.publicKey(), verified: false }]);
  confirmContact(keeper, 1, { address: owner.publicKey(), code: codeOf(sent) }, NOW + 5);
  await reportDeath(keeper, 1, NOW + 10);
  assert.match(sent.at(-1)!.text, /faça o check-in/);
  assert.equal(sent.at(-1)!.to, "dono@example.com");
});

test("guardians are warned in their own words, and unconfirmed mailboxes get nothing", async () => {
  const { keeper, sent } = setup();
  await saveContact(keeper, 1, sign(guardian, "g@example.com"), NOW);
  await saveContact(keeper, 1, sign(owner, "dono@example.com"), NOW);
  confirmContact(keeper, 1, { address: guardian.publicKey(), code: /: (\d{6})\n/.exec(sent[0].text)![1] }, NOW);
  const before = sent.length;
  await reportDeath(keeper, 1, NOW + 10);
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1)!.to, "g@example.com");
  assert.match(sent.at(-1)!.text, /não confirma nada|confirms nothing/);
});

test("only the owner or a guardian can register, with a fresh valid signature", async () => {
  const { keeper } = setup();
  await fails(saveContact(keeper, 1, sign(stranger, "x@example.com"), NOW), 403);
  await fails(saveContact(keeper, 1, sign(owner, "x@example.com", NOW - 3600), NOW), 400);
  await fails(saveContact(keeper, 1, { ...sign(owner, "a@example.com"), email: "b@example.com" }, NOW), 401);
  await fails(saveContact(keeper, 1, { ...sign(owner, "a@example.com"), address: guardian.publicKey() }, NOW), 401);
  await fails(saveContact(keeper, 1, sign(owner, "not-an-email"), NOW), 400);
});

test("a wrong code is refused, and five tries lock it", async () => {
  const { keeper, sent } = setup();
  await saveContact(keeper, 1, sign(owner, "dono@example.com"), NOW);
  const right = codeOf(sent);
  const wrong = right === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) await fails(() => confirmContact(keeper, 1, { address: owner.publicKey(), code: wrong }, NOW), 401);
  await fails(() => confirmContact(keeper, 1, { address: owner.publicKey(), code: right }, NOW), 410);
});

test("a code expires", async () => {
  const { keeper, sent } = setup();
  await saveContact(keeper, 1, sign(owner, "dono@example.com"), NOW);
  await fails(() => confirmContact(keeper, 1, { address: owner.publicKey(), code: codeOf(sent) }, NOW + 901), 410);
});

test("reports: once an hour per plan, never on a finished plan, and not without e-mail", async () => {
  const { keeper } = setup();
  await reportDeath(keeper, 1, NOW);
  await fails(reportDeath(keeper, 1, NOW + 60), 429);
  await reportDeath(keeper, 1, NOW + 3601);
  await fails(reportDeath(setup(2).keeper, 1, NOW), 409);
  await fails(reportDeath(setup(0, false).keeper, 1, NOW), 503);
});

test("the API never returns an e-mail address, and refuses a body that is too large", async () => {
  const { keeper, sent } = setup();
  const call = async (method: string, url: string, body?: unknown) => {
    let code = 0, text = "";
    const text0 = body === undefined ? "" : JSON.stringify(body);
    const handlers: Record<string, (a?: any) => void> = {};
    const req: any = { method, url, on: (e: string, f: any) => { handlers[e] = f; } };
    const done = createApiHandler(keeper)(req, { writeHead(c) { code = c; }, end(b) { text = b; } });
    handlers.data?.(Buffer.from(text0)); handlers.end?.();
    await done;
    return { code, text };
  };
  const saved = await call("POST", "/plans/1/contact", sign(owner, "secreto@example.com", Math.floor(Date.now() / 1000)));
  assert.equal(saved.code, 202);
  const list = await call("GET", "/plans/1/contacts");
  assert.ok(!list.text.includes("secreto@example.com"));
  assert.ok(!saved.text.includes("secreto@example.com"));
  assert.equal(sent.length, 1);
  assert.equal((await call("POST", "/plans/1/contact", { junk: "x".repeat(5000) })).code, 413);
  assert.equal((await call("OPTIONS", "/plans/1/contact")).code, 204);
  assert.equal((await call("DELETE", "/plans/1")).code, 405);
});
