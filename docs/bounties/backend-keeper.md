# Backend, Automation & Agents — the inheritance keeper

**Bounty:** Caatinga Bounties · Backend, Automation & Agents (150 USDC)
**Repository:** [github.com/ThaisFReis/heranca-stellar](https://github.com/ThaisFReis/heranca-stellar) · **Video:** `<VIDEO_URL>`

## What we built

A keeper + event indexer + status API (`keeper/`) for a four-contract inheritance protocol deployed
with Caatinga. Inheritance plans need someone to act when deadlines pass — open the grace period
when the owner goes silent, execute when guardians have confirmed. In our contracts those calls need
**no permission**: anyone can make them and the contract accepts only when the plan's rules allow.
The keeper is the reliable "anyone": it holds no power over funds, and more than one can run.

- **Indexer:** `getEvents` for registry, trigger and vault from a cursor stored in SQLite; discovers
  plans from `plan_created`.
- **Keeper:** reads on-chain state each cycle and calls `trigger.start_grace`, `trigger.execute`,
  and `bump` (TTL/rent renewal) on the three contracts.
- **Notifications:** logged once per occasion (owner close to the check-in deadline; guardians need
  to confirm) — the hook for e-mail/WhatsApp.
- **API:** `GET /health`, `/contracts`, `/actions`, `/plans`, `/plans/:id`, `/plans/:id/events`.

Node 24 runs the TypeScript directly (no build); SQLite is Node's built-in `node:sqlite`; the only
dependency is `@stellar/stellar-sdk`. Details: [`keeper/README.md`](../../keeper/README.md).

## Rules → evidence

| Rule | Evidence |
| --- | --- |
| Deploy at least one contract with Caatinga | Four (`ctg deploy` of the graph + `ctg wire`); IDs in [`caatinga.artifacts.json`](../../caatinga.artifacts.json) |
| Resolve contract IDs from Caatinga artifacts, not hardcoded | `keeper/src/artifacts.ts` reads `caatinga.artifacts.json` at start, every cycle and on file change (watching the directory to catch atomic writes); no ID in code or `.env`; a broken file keeps the previous version. Tests: `artefatos: detecta upgrade (wasmHash) e troca de ID sem reiniciar` |
| **Continued operation after a contract upgrade** | Live demo: with the keeper running, `ctg upgrade trigger` replaced the WASM (same contract ID; new `version()` returns 2). The keeper logged `wasm_upgraded` without restarting and then executed the plan on the upgraded contract: `execute` [`75c704b9…`](https://stellar.expert/explorer/testnet/tx/75c704b92fb8903b7be391fb45f0ae21b3a6723419d53a537bc68a6fddc56b72). `ctg deploy --upgrade` (new ID) is also handled (`contract_id_changed`) |
| Error handling, retries, idempotency | See below |
| Secure key management, no secrets committed | [`docs/keys.md`](../keys.md): keeper key only in `KEEPER_SECRET` (env/CI secret) or a Stellar CLI identity outside the repo; the keeper account can only pay fees; rotation needs no contract change; `.gitignore` covers secrets, demo data and the keeper DB |
| Runnable backend service | `cd keeper && npm install && KEEPER_IDENTITY=<identity> npm start` |
| Evidence of failure handling | [`docs/evidence/keeper-demo.jsonl`](../evidence/keeper-demo.jsonl), [`docs/evidence/demo-keeper.txt`](../evidence/demo-keeper.txt) |
| Video + friction log | `<VIDEO_URL>`, [`docs/friction-log.md`](../friction-log.md) |

## Reliability

| | How |
| --- | --- |
| **Idempotency** | (1) Decisions always use the state read from chain in this cycle. (2) Each action has a key `plan:action:marker` (e.g. `5:execute:<grace_started>`) reserved in SQLite before sending; a done or in-flight action is never resent. (3) Contracts refuse what doesn't fit — a duplicate from another keeper instance ends in `WrongState` (#304), recorded as `skipped`. |
| **No resend after acceptance** | Once the network accepts a transaction, retries poll the same hash; it is resent only if it expired (60 s validity) without landing. We found this bug in our own first run (a `bump` accepted, then a failure reading the fee caused 3 resends) — fixed, with a regression test. |
| **Retries** | Exponential backoff with jitter (0.5 → 1 → 2 → 4 s, 5 attempts) for network/RPC errors. Contract errors are not retried: `TooEarly` (#305) and `ThresholdNotMet` (#308) become `waiting` and are re-evaluated next cycle. |
| **Isolation** | A failing plan doesn't stop the others; a failed cycle is reported in `/health` (503) and the next cycle resumes from the cursor. |
| **Rent** | `bump` uses one idempotency key per contract, so a failure on one contract doesn't resend the others. |

## Live demo (testnet, plan 5, 2026-12-02 01:18–01:20 UTC)

`scripts/flaky-rpc.mjs` sits between the keeper and the RPC and can be taken down on command;
`scripts/demo-keeper.sh` drives the scenario.

| Time (UTC) | What happened |
| --- | --- |
| 01:18:42 | Plan created (estate mode); **RPC taken down for 25 s** |
| 01:18:42–01:19:07 | `retry` with backoff (0.5 → 1.1 → 2.4 → 4.3 s), one `tick_failed`; `/health` → 503 with the error |
| 01:19:12 | RPC back; the keeper alone calls `start_grace` [`8d4894e1…`](https://stellar.expert/explorer/testnet/tx/8d4894e17d92a90b29202b855d20f2c0613be37c1815d9e6305ed3e55d7e4a2d) |
| 01:19:14 | Two guardians confirm |
| 01:19:53 | **`ctg upgrade trigger` while the keeper runs**; keeper logs `wasm_upgraded` |
| 01:20:22 | Grace over; keeper calls `execute` on the upgraded Trigger → `vault.release` |
| after | `claim_estate`: 100 TUSDC to the estate account |

`start_grace` and `execute` were each sent exactly once (`GET /actions`). Two Trigger `bump`s failed
in the ledger, racing other writes to the same contract (`resource_limit_exceeded` right after
`start_grace`, `trapped` during the upgrade); they were recorded as `failed` and redone next cycle.

## Tests

`cd keeper && npm test` — 11 tests, no network: decision per state (deadline, warning, grace,
threshold, invalid guardian), contract error extraction, backoff, no retry on contract errors,
action idempotency, reprocessed events don't duplicate, WASM/ID changes in artifacts, broken
artifacts file, and no resend after an accepted transaction.

## Reproduce

```bash
node scripts/flaky-rpc.mjs
(cd keeper && npm install && KEEPER_IDENTITY=<identity> RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)
scripts/demo-keeper.sh
curl -s localhost:8787/health | jq; curl -s localhost:8787/actions | jq
```
