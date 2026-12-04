// Sends vault.claim_zk to the ledger — including an invalid proof — so the
// rejection is recorded on-chain, not only in simulation.
//
// `stellar contract invoke` does not send a transaction whose simulation fails.
// Here we simulate with the VALID proof (to get the footprint and resources)
// and send with the chosen proof. With a tampered proof, the contract runs in
// the ledger, the verifier returns false and the transaction fails with #110.
//
// usage: SOURCE_SECRET=S... node tools/onchain-claim.mjs <vault> <plan_id> <recipient G...> <valid_args.json> [sent_args.json]
import { readFileSync } from "node:fs";
import { Account, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";

const [vaultId, planId, recipient, validPath, sendPath] = process.argv.slice(2);
const server = new rpc.Server(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const kp = Keypair.fromSecret(process.env.SOURCE_SECRET);
const bytes = (hex) => nativeToScVal(Buffer.from(hex, "hex"));
const proofVal = (p) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: bytes(p.a) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: bytes(p.b) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: bytes(p.c) }),
  ]);
const call = (a) =>
  new Contract(vaultId).call(
    "claim_zk",
    nativeToScVal(BigInt(planId), { type: "u64" }),
    nativeToScVal(recipient, { type: "address" }),
    nativeToScVal(a.bps, { type: "u32" }),
    nativeToScVal(BigInt(a.nullifier), { type: "u256" }),
    proofVal(a.proof),
  );

const valid = JSON.parse(readFileSync(validPath, "utf8"));
const sent = JSON.parse(readFileSync(sendPath ?? validPath, "utf8"));
const account = await server.getAccount(kp.publicKey());
// Copy of the account for the simulation: building a transaction advances the object's sequence.
const base = () => new TransactionBuilder(new Account(account.accountId(), account.sequenceNumber()), { fee: "100", networkPassphrase: Networks.TESTNET }).setTimeout(60);

const sim = await server.simulateTransaction(base().addOperation(call(valid)).build());
if (rpc.Api.isSimulationError(sim)) throw new Error("simulation of the valid proof failed: " + sim.error);

const fee = (BigInt(sim.minResourceFee) + 10_000n).toString();
const tx = new TransactionBuilder(account, { fee, networkPassphrase: Networks.TESTNET })
  .setTimeout(60)
  .setSorobanData(sim.transactionData.build())
  .addOperation(call(sent))
  .build();
tx.sign(kp);
const res = await server.sendTransaction(tx);
if (res.status === "ERROR") {
  console.log(JSON.stringify({ hash: res.hash, status: "SEND_ERROR", result: res.errorResult?.toXDR?.("base64") ?? res.errorResultXdr ?? res }));
  process.exit(1);
}
const done = await server.pollTransaction(res.hash, { attempts: 30 });
let detail = "";
if (done.status === "FAILED") {
  const events = done.diagnosticEventsXdr ?? [];
  detail = events.map((e) => e.toXDR("base64")).join(" ").length ? "(see diagnostic events)" : "";
}
console.log(JSON.stringify({ hash: res.hash, status: done.status, ledger: done.ledger, detail }));
