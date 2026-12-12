# Backend, Automation & Agents — the inheritance keeper

> **Archived. Not part of the Zero-Knowledge & Privacy submission.** Colofon is submitted to that track only
> ([`zk-privacy.md`](../../bounties/zk-privacy.md)). This page is kept as written for reference; its `<VIDEO_URL>`
> placeholders are intentionally left unresolved because no video exists for this track.

**Bounty:** Caatinga Bounties · Backend, Automation & Agents (150 USDC)
**Repository:** [github.com/ThaisFReis/colofon](https://github.com/ThaisFReis/colofon) · **Video:** `<VIDEO_URL>`

## What we built

A keeper + event indexer + status API (`keeper/`) for a four-contract inheritance protocol deployed
with Caatinga. Inheritance plans need someone to act when deadlines pass — open the grace period
when the owner goes silent, execute when guardians have confirmed. In our contracts those calls need
**no permission**: anyone can make them and the contract accepts only when the plan's rules allow.
The keeper is the reliable "anyone": it holds no power over funds, and more than one can run.

- **Indexer:** `getEvents` for registry, trigger and vault from a cursor stored in SQLite; discovers
  plans from `plan_created`.
- **Keeper:** reads on-chain state each cycle and calls `trigger.start_grace`, `trigger.execute`,
  `vault.sweep`, and `bump` (TTL/rent renewal) on the three contracts.
- **Notifications:** once per occasion (owner close to the check-in deadline; guardians need to
  confirm), logged and optionally e-mailed over SMTP; a failed send is retried without mailing again
  those who already got it.
- **API:** `GET /health`, `/contracts`, `/actions`, `/plans`, `/plans/:id`, `/plans/:id/events`.

Node 24 runs the TypeScript directly (no build); SQLite is Node's built-in `node:sqlite`; the only
dependency is `@stellar/stellar-sdk`. Details: [`keeper/README.md`](../../../keeper/README.md).

## Rules → evidence

| Rule | Evidence |
| --- | --- |
| Deploy at least one contract with Caatinga | Four (`ctg deploy` of the graph + `ctg wire`); IDs in [`caatinga.artifacts.json`](../../../caatinga.artifacts.json) |
| Resolve contract IDs from Caatinga artifacts, not hardcoded | `keeper/src/artifacts.ts` reads `caatinga.artifacts.json` at start, every cycle and on file change (watching the directory to catch atomic writes); no ID in code or `.env`; a broken file keeps the previous version. Tests: `artifacts: detects upgrade (wasmHash) and ID change without restarting` |
| **Continued operation after a contract upgrade** | Live demo: with the keeper running, `ctg upgrade trigger` replaced the WASM (same contract ID; new `version()` returns 3). The keeper logged `wasm_upgraded` without restarting and then executed the plan on the upgraded contract: `execute` [`64b5434f…`](https://stellar.expert/explorer/testnet/tx/64b5434f378bac271fc64ab5860f9e4dd4ecdb43afd3dc9cd362e9639dfc1bc5). `ctg deploy --upgrade` (new ID) is also handled (`contract_id_changed`) |
| Error handling, retries, idempotency | See below |
| Secure key management, no secrets committed | [`docs/keys.md`](../../keys.md): keeper key only in `KEEPER_SECRET` (env/CI secret) or a Stellar CLI identity outside the repo; the keeper account can only pay fees; rotation needs no contract change; `.gitignore` covers secrets, demo data and the keeper DB |
| Runnable backend service | `cd keeper && npm install && KEEPER_IDENTITY=<identity> npm start` |
| Evidence of failure handling | [`keeper-demo-v2.jsonl`](../../evidence/keeper-demo-v2.jsonl), [`demo-keeper-v2.txt`](../../evidence/demo-keeper-v2.txt), [`demo-sweep.txt`](../../evidence/demo-sweep.txt) |
| Video + friction log | `<VIDEO_URL>`, [`docs/friction-log.md`](../../friction-log.md) |

## Reliability

| | How |
| --- | --- |
| **Idempotency** | (1) Decisions always use the state read from chain in this cycle. (2) Each action has a key `plan:action:marker` (e.g. `5:execute:<grace_started>`) reserved in SQLite before sending; a done or in-flight action is never resent. (3) Contracts refuse what doesn't fit — a duplicate from another keeper instance ends in `WrongState` (#304), recorded as `skipped`. |
| **No resend after acceptance** | Once the network accepts a transaction, retries poll the same hash; it is resent only if it expired (60 s validity) without landing. We found this bug in our own first run (a `bump` accepted, then a failure reading the fee caused 3 resends) — fixed, with a regression test. |
| **Retries** | Exponential backoff with jitter (0.5 → 1 → 2 → 4 s, 5 attempts) for network/RPC errors. Contract errors are not retried: `TooEarly` (#305) and `ThresholdNotMet` (#308) become `waiting` and are re-evaluated next cycle. |
| **Isolation** | A failing plan doesn't stop the others; a failed cycle is reported in `/health` (503) and the next cycle resumes from the cursor. |
| **Rent** | `bump` uses one idempotency key per contract, so a failure on one contract doesn't resend the others. |

## Live demo (testnet, plan 2, 2026-12-04 02:15–02:19 UTC)

`scripts/flaky-rpc.mjs` sits between the keeper and the RPC and can be taken down on command;
`scripts/demo-keeper.sh` drives the scenario.

| Time (UTC) | What happened |
| --- | --- |
| 02:15:12 | Plan created with a designated estate; then **the RPC is taken down for 25 s** |
| 02:15:27–02:15:49 | `retry` with backoff (0.4 → 1.1 → 2.5 → 4.1 s), two `tick_failed`; `/health` reports the error |
| 02:16:12 | RPC back; the keeper alone calls `start_grace` [`235b63dd…`](https://stellar.expert/explorer/testnet/tx/235b63dd99c17f71738b5761a7d0e5faf9869b77552f74d8f253597fd3f267c4) |
| 02:16:27–02:16:37 | Two guardians confirm |
| 02:17:02 | **`ctg upgrade trigger` while the keeper runs** [`d29d59ab…`](https://stellar.expert/explorer/testnet/tx/d29d59abebcef4438a60491c623761c7bca340063e8208f1e3d09b8b6bc4d8f0); the keeper logs `wasm_upgraded` |
| 02:17:17 | Grace over; the keeper calls `execute` on the upgraded Trigger → `vault.release` |
| 02:17:37–02:17:47 | Guardians designate the estate account |
| 02:19:07 | `claim_estate`: 100 TUSDC to the designated account [`4c6c0e5f…`](https://stellar.expert/explorer/testnet/tx/4c6c0e5f3dbc9422cae0ee8bf0679ccd671f54d1e46af5546277e2839ce1e8c6). The script's first attempt failed with a client connection error and was repeated by hand (see the log) |

**Sweep (plan 4).** Nobody claims an heir plan; after the claim window the keeper calls `vault.sweep`
on its own [`29e6edec…`](https://stellar.expert/explorer/testnet/tx/29e6edec374630e13bf4b6bd30bf7cac4c6b984b136aa6d8d037cc24d2fb6d66) and the 100 TUSDC reach the designated estate account.

## Tests

`cd keeper && npm test` — 19 tests, no network: decision per state (deadline, warning, grace,
threshold, invalid guardian), contract error extraction, backoff, no retry on contract errors,
action idempotency, reprocessed events don't duplicate, WASM/ID changes in artifacts, broken
artifacts file, and no resend after an accepted transaction.

## Reproduce

```bash
node scripts/flaky-rpc.mjs
(cd keeper && npm install && KEEPER_IDENTITY=<identity> RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)
scripts/demo-keeper.sh
scripts/demo-sweep.sh      # with the keeper pointed at the real RPC
curl -s localhost:8787/health | jq; curl -s localhost:8787/actions | jq
```
