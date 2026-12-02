// Ponto de entrada: carrega configuração do ambiente, abre o banco, sobe a API
// e roda o ciclo do keeper a cada INTERVAL_MS.
//
// Chave do keeper (nunca no repositório; ver docs/keys.md):
//   KEEPER_SECRET=S...            segredo direto (ex.: secret do CI), ou
//   KEEPER_IDENTITY=heranca-keeper  identidade do Stellar CLI, lida na partida.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { Artifacts } from "./artifacts.ts";
import { Chain } from "./chain.ts";
import { Db } from "./db.ts";
import { Keeper } from "./keeper.ts";
import { startApi } from "./api.ts";
import { createLog } from "./log.ts";

const env = process.env;
const log = createLog();
const network = env.NETWORK ?? "testnet";
const passphrase = env.NETWORK_PASSPHRASE ?? (network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET);
const rpcUrl = env.RPC_URL ?? (network === "mainnet" ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org");

function loadKeypair(): Keypair {
  if (env.KEEPER_SECRET) return Keypair.fromSecret(env.KEEPER_SECRET);
  if (env.KEEPER_IDENTITY) {
    const secret = execFileSync("stellar", ["keys", "show", env.KEEPER_IDENTITY], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return Keypair.fromSecret(secret);
  }
  throw new Error("defina KEEPER_SECRET ou KEEPER_IDENTITY (ver docs/keys.md)");
}

const keypair = loadKeypair();
const artifacts = new Artifacts(resolve(env.ARTIFACTS ?? "../caatinga.artifacts.json"), network, log);
artifacts.reload();
artifacts.watch();

const chain = new Chain(rpcUrl, passphrase, keypair, log);
const db = new Db(resolve(env.DB_PATH ?? "data/keeper.db"));
const keeper = new Keeper(artifacts, chain, db, log, {
  bumpIntervalSecs: Number(env.BUMP_INTERVAL_SECS ?? 86_400),
  startLedger: env.START_LEDGER ? Number(env.START_LEDGER) : undefined,
  seedPlans: (env.PLAN_IDS ?? "").split(",").filter(Boolean).map(Number),
});

const port = Number(env.PORT ?? 8787);
const api = startApi(keeper, port);
const intervalMs = Number(env.INTERVAL_MS ?? 10_000);
log.info("keeper_started", { network, rpc: rpcUrl, keeper: keypair.publicKey(), port, interval_ms: intervalMs });

await keeper.tick();
const timer = setInterval(() => keeper.tick(), intervalMs);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log.info("keeper_stopping", { signal: sig });
    clearInterval(timer);
    api.close();
    process.exit(0);
  });
}
