// Read-only: quotes, by SIMULATION only (nothing signed or sent), what uploading each WASM file would cost today.
// The quote includes the write fee and the rent for the network's minimum persistent TTL.
//   node tools/upload-quote.mjs <file.wasm>...
import { readFileSync } from "node:fs";
import { Account, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const SOURCE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"; // never signs: simulation only
for (const f of process.argv.slice(2)) {
  const wasm = readFileSync(f);
  const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: "100", networkPassphrase: "Test SDF Network ; September 2015" })
    .addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  console.log(JSON.stringify(rpc.Api.isSimulationError(sim) ? { file: f, bytes: wasm.length, error: sim.error.slice(0, 200) } : { file: f, bytes: wasm.length, fee_stroops: sim.minResourceFee }));
}
