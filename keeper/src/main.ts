// Entry point: loads configuration from the environment, opens the database,
// starts the API and runs the keeper cycle every INTERVAL_MS.
//
// Keeper key (never in the repository; see docs/keys.md):
//   KEEPER_SECRET=S...            secret passed directly (e.g. a CI secret), or
//   KEEPER_IDENTITY=heranca-keeper  Stellar CLI identity, read at startup.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { Artifacts } from "./artifacts.ts";
import { Chain } from "./chain.ts";
import { Db } from "./db.ts";
import { Keeper } from "./keeper.ts";
import { startApi } from "./api.ts";
import { loadContacts, smtpSender } from "./notify.ts";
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
  throw new Error("set KEEPER_SECRET or KEEPER_IDENTITY (see docs/keys.md)");
}

const keypair = loadKeypair();
const artifacts = new Artifacts(resolve(env.ARTIFACTS ?? "../caatinga.artifacts.json"), network, log);
artifacts.reload();
artifacts.watch();

const chain = new Chain(rpcUrl, passphrase, keypair, log);
const db = new Db(resolve(env.DB_PATH ?? "data/keeper.db"));
// E-mail is optional and needs all three; contacts are read once, at start.
// Contacts come from the owners and guardians themselves (notices.ts); NOTIFY_CONTACTS is an optional extra file.
const mail = env.SMTP_URL && env.SMTP_FROM
  ? { send: smtpSender(env.SMTP_URL, env.SMTP_FROM), contacts: env.NOTIFY_CONTACTS ? loadContacts(resolve(env.NOTIFY_CONTACTS)) : {} }
  : undefined;
const keeper = new Keeper(artifacts, chain, db, log, {
  bumpIntervalSecs: Number(env.BUMP_INTERVAL_SECS ?? 86_400),
  startLedger: env.START_LEDGER ? Number(env.START_LEDGER) : undefined,
  verifierMinTtlLedgers: env.VERIFIER_MIN_TTL_LEDGERS ? Number(env.VERIFIER_MIN_TTL_LEDGERS) : undefined,
  verifierExtendToLedgers: env.VERIFIER_EXTEND_TO_LEDGERS ? Number(env.VERIFIER_EXTEND_TO_LEDGERS) : undefined,
  seedPlans: (env.PLAN_IDS ?? "").split(",").filter(Boolean).map(Number),
  mail,
  // Sponsored heir claims: 0 switches the route off. The default covers a handful of claims per day (a claim costs about 0.08 XLM).
  sponsorDailyStroops: Number(env.KEEPER_SPONSOR_DAILY_STROOPS ?? 0),
});

if (keeper.sponsorDailyStroops > 0n && !env.CORS_ORIGIN) {
  // Browsers on any site could call the route that spends this keeper's XLM. CORS is not authentication (curl ignores
  // it), but pinning the origin stops other websites from using the budget through their visitors.
  log.warn("sponsor_cors_open", { hint: "sponsored claims are on and CORS_ORIGIN is not set: set it to the app's origin" });
}

const port = Number(env.PORT ?? 8787);
const api = startApi(keeper, port, env.CORS_ORIGIN ?? "*", env.KEEPER_TRUST_PROXY === "1");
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
