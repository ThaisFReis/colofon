// Sends a contract call to the ledger even though it will fail, so the rejection is
// recorded on-chain (not only in a simulation). It simulates the VALID call to get the
// footprint and resources, then swaps in the INVALID arguments, signs and submits.
// Only for calls that need no authorization entries (pool.withdraw).
// usage: SECRET=$(stellar keys secret <id>) node keeper/tools/send-forced.mjs <contract> <fn> '<valid args json>' '<invalid args json>'
// The args JSON is a list of {type, value} for nativeToScVal, or {address}, or {proof:{a,b,c}}.
import { Address, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, xdr, Contract } from "@stellar/stellar-sdk";
const [contractId, fn, validJson, invalidJson] = process.argv.slice(2);
const server = new rpc.Server(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const kp = Keypair.fromSecret(process.env.SECRET);
const toScVal = (a) => {
  if (a.address) return new Address(a.address).toScVal();
  if (a.proof) return xdr.ScVal.scvMap(["a", "b", "c"].map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: nativeToScVal(Buffer.from(a.proof[k], "hex"), { type: "bytes" }) })));
  return nativeToScVal(a.type === "u256" || a.type === "i128" || a.type === "u64" ? BigInt(a.value) : a.value, { type: a.type });
};
const build = async (args) => new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: "1000000", networkPassphrase: Networks.TESTNET })
  .addOperation(new Contract(contractId).call(fn, ...args.map(toScVal))).setTimeout(120).build();
const valid = await build(JSON.parse(validJson));
const sim = await server.simulateTransaction(valid);
if (rpc.Api.isSimulationError(sim)) throw new Error(`the valid call does not simulate: ${sim.error}`);
// Same footprint and resources as the valid call, with the invalid arguments.
const bad = await build(JSON.parse(invalidJson));
const data = sim.transactionData.build();
const tx = TransactionBuilder.cloneFrom(bad, { fee: (BigInt(sim.minResourceFee) + 1_000_000n).toString(), sorobanData: data, networkPassphrase: Networks.TESTNET }).build();
tx.sign(kp);
const sent = await server.sendTransaction(tx);
let got = sent;
for (let i = 0; i < 30 && (got.status === "PENDING" || got.status === "NOT_FOUND" || got.status === "TRY_AGAIN_LATER"); i++) {
  await new Promise((r) => setTimeout(r, 2000));
  got = await server.getTransaction(sent.hash);
}
console.log(JSON.stringify({ hash: sent.hash, status: got.status, ledger: got.ledger ?? null }));
