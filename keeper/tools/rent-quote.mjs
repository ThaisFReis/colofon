// Read-only rent quote: asks the network, by SIMULATION only (nothing is signed or sent), what it would charge today to
// extend each contract's code and instance to the maximum TTL, and derives the price per KB per 180 days.
//   node tools/rent-quote.mjs [network]      (run from keeper/, network defaults to testnet)
import { readFileSync } from "node:fs";
import { Account, Address, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";

const network = process.argv[2] || "testnet";
const art = JSON.parse(readFileSync(new URL("../../caatinga.artifacts.json", import.meta.url), "utf8")).networks[network];
const RPC = { testnet: "https://soroban-testnet.stellar.org" }[network];
if (!art || !RPC) throw new Error(`no artifacts or RPC for ${network}`);
const PASSPHRASE = { testnet: "Test SDF Network ; September 2015" }[network];
const server = new rpc.Server(RPC);
// Any well-formed account works for a simulation: it is never signed or sent.
const SOURCE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const MAX_TTL = 3_110_400; // ledgers, network max_entry_ttl (≈ 180 days at 5 s)

const latest = (await server.getLatestLedger()).sequence;
const rows = [];
for (const [name, c] of Object.entries(art.contracts)) {
  const keys = {
    code: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(c.wasmHash, "hex") })),
    instance: xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: Address.fromString(c.contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.fromName("persistent"),
    })),
  };
  for (const [kind, key] of Object.entries(keys)) {
    const got = (await server.getLedgerEntries(key)).entries[0];
    if (!got) { rows.push({ name, kind, error: "not found" }); continue; }
    const bytes = got.val.toXDR().length;
    const liveUntil = got.liveUntilLedgerSeq;
    const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: "100", networkPassphrase: PASSPHRASE })
      .addOperation(Operation.extendFootprintTtl({ extendTo: MAX_TTL - 1 }))
      .setSorobanData(new SorobanDataBuilder().setReadOnly([key]).build())
      .setTimeout(60).build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) { rows.push({ name, kind, bytes, error: sim.error }); continue; }
    const fee = BigInt(sim.minResourceFee);
    const added = latest + MAX_TTL - 1 - liveUntil; // ledgers the extension would add
    const perKb180 = added > 0 ? Number(fee) / 1e7 / (bytes / 1024) * (MAX_TTL / added) : null;
    rows.push({ name, kind, bytes, live_until: liveUntil, ledgers_added: added, fee_stroops: String(fee), xlm_per_kb_per_180d: perKb180 && +perKb180.toFixed(3) });
  }
}
console.log(JSON.stringify({ network, latest_ledger: latest, at: new Date().toISOString(), rows }, null, 1));
