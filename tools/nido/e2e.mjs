// End to end on testnet with a Nido passkey smart account as the plan OWNER:
//   create the account -> install rules (admin, deposit, capped agent top-up) -> create plan ->
//   deposit (by the owner and by a capped agent key) -> check-in -> inactivity -> grace -> guardians
//   -> execute -> claim. Prints every transaction hash. Usage: node e2e.mjs
import { readFileSync } from "node:fs";
import { Asset, Keypair, Networks, Operation, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { NidoAccount, addr, callAs, createNidoAccount, fund, i128, newP256, sleep, u64 } from "./lib.mjs";

const art = JSON.parse(readFileSync(new URL("../../caatinga.artifacts.json", import.meta.url), "utf8")).networks.testnet.contracts;
const REG = art.registry.contractId, TRG = art.trigger.contractId, VLT = art.vault.contractId;
const XLM = Asset.native().contractId(Networks.TESTNET);
const INACTIVITY = 30, GRACE = 30;
const log = (s) => console.log(`\n== [${new Date().toISOString().slice(11, 19)}] ${s}`);
const refused = async (what, p) => { try { await p; console.log(`UNEXPECTED: ${what} was accepted`); process.exitCode = 1; } catch (e) { console.log(`ok, ${what} refused: ${String(e.message).slice(0, 90)}`); } };
const map = (o) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })));

log("fund the fee payer, the guardian and the trust account");
const payer = Keypair.random(), guardian = Keypair.random(), trust = Keypair.random();
for (const k of [payer, guardian, trust]) await fund(k);

log("create a Nido account (passkey = admin)");
const admin = newP256(), agent = newP256();
const acct = await createNidoAccount(payer, admin);
console.log("account", acct.address);
await callAs(payer, XLM, "transfer", [addr(payer.publicKey()), addr(acct.address), i128(300_000_000)]);

log("install rules: admin, owner deposit, and an agent limited to vault.deposit with a spending cap");
const until = (await (await import("./lib.mjs")).server.getLatestLedger()).sequence + 6_300_000; // about one year
const applied = await acct.applyDoc({
  signers: [{ id: "admin", pub: admin.pub }, { id: "agent", pub: agent.pub }],
  permissions: [
    { name: "admin", on: "self-admin", by: ["admin"] },
    { name: "owner-deposit", on: { contract: XLM }, by: ["admin"], functions: ["transfer"] },
    { name: "agent-vault", on: { contract: VLT }, by: ["agent"], functions: ["deposit"], until },
    { name: "agent-transfer", on: { contract: XLM }, by: ["agent"], functions: ["transfer"], until, cap: { limit: "30000000", "period-ledgers": 17280 } },
  ],
});
console.log("apply_doc", applied.hash, "doc", applied.docHash.slice(0, 12));
const id = { ownerDeposit: await acct.ruleId("owner-deposit"), agentVault: await acct.ruleId("agent-vault"), agentTransfer: await acct.ruleId("agent-transfer") };

log("create_plan: owner = the Nido account (Trust destination, 1 guardian)");
const cfg = map({
  asset: addr(XLM), destination: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Trust"), addr(trust.publicKey())]),
  guardians: xdr.ScVal.scvVec([addr(guardian.publicKey())]), threshold: nativeToScVal(1, { type: "u32" }),
  inactivity_secs: u64(INACTIVITY), grace_secs: u64(GRACE), challenge_secs: u64(30), claim_window_secs: u64(86400),
});
const created = await acct.execute(REG, "create_plan", [addr(acct.address), cfg]);
const plan = Number(created.ret); console.log("plan", plan, created.hash);

log("owner deposits 5 XLM through the passkey (vault.deposit -> token.transfer, two auth contexts)");
console.log((await acct.execute(VLT, "deposit", [u64(plan), addr(acct.address), i128(50_000_000)], [0, id.ownerDeposit])).hash);

log("agent key tops up 2 XLM (scoped rule, no passkey); a second 2 XLM exceeds the 3 XLM cap");
const topUp = (n) => acct.invokeScoped(VLT, "deposit", [u64(plan), addr(acct.address), i128(n)], [id.agentVault, id.agentTransfer], agent);
console.log((await topUp(20_000_000)).hash);
await refused("the second top-up (over the cap)", topUp(20_000_000));
await refused("an agent check-in (a check-in is proof of life; only the owner passkey may give it)",
  acct.invokeScoped(TRG, "check_in", [u64(plan)], [id.agentVault], agent));

log("owner check-in with the passkey");
console.log((await acct.execute(TRG, "check_in", [u64(plan)])).hash);

log(`inactivity (${INACTIVITY}s), then anyone opens the grace period`);
await sleep((INACTIVITY + 5) * 1000);
console.log((await callAs(payer, TRG, "start_grace", [u64(plan)])).hash);
log("the guardian confirms");
console.log((await callAs(guardian, TRG, "confirm_death", [u64(plan), addr(guardian.publicKey())])).hash);
log(`grace (${GRACE}s), then anyone executes`);
await sleep((GRACE + 5) * 1000);
console.log((await callAs(payer, TRG, "execute", [u64(plan)])).hash);

log("claim_estate (anyone): pays the Trust account");
const bal = async () => (await callAs(payer, XLM, "balance", [addr(trust.publicKey())])).ret;
const before = await bal();
const claim = await callAs(payer, VLT, "claim_estate", [u64(plan)]);
console.log(claim.hash, "paid", claim.ret, "stroops; trust balance", before, "->", await bal());
if (claim.ret !== 70_000_000n) { console.log("UNEXPECTED amount (expected 7 XLM = 5 owner + 2 agent)"); process.exitCode = 1; }
console.log(process.exitCode ? "\nFAILED" : "\nPASSED");
