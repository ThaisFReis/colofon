# Keeper, indexer and status API

Node service (TypeScript running directly on Node 24, no build step) that keeps inheritance plans
moving without any operator having power over the funds:

- **Indexer:** reads the `registry`, `trigger` and `vault` events (`getEvents`) from a cursor stored
  in SQLite; discovers plans through `plan_created`.
- **Keeper:** on each cycle, for each open plan, reads the on-chain state and calls what anyone can
  call: `trigger.start_grace` when the inactivity period ends, `trigger.execute` when the grace period
  ends with a majority of guardians, and `bump` on the three contracts once a day (this is where the
  code and instance rent is paid; see `docs/costs.md`).
- **Alerts:** logs, once per occasion, when the owner is close to the check-in deadline and when the
  guardians need to confirm, and e-mails them when SMTP is configured.
- **API** (read only): `GET /health`, `/contracts`, `/actions`, `/plans`, `/plans/:id`,
  `/plans/:id/events`. `/plans/:id` includes `estate` (the account the Vault can pay, or `null`) and
  `estate_proposal`; an unknown plan is `404`, an unreachable RPC `502`; the heirs root is left out.
  Responses allow any origin (`CORS_ORIGIN` restricts it). `/health` shows the RPC URL, so do not
  expose the API publicly if that URL carries a key.

## Run

```bash
cd keeper
npm install
KEEPER_IDENTITY=heranca-keeper npm start          # Stellar CLI identity, or
KEEPER_SECRET=S... npm start                      # secret from the environment/CI
```

Or in a container (build from the repository root; tested: the service starts and reads the artifacts):

```bash
docker build -f keeper/Dockerfile -t colofon-keeper .
docker run --env-file keeper/.env -v keeper-data:/app/keeper/data -p 8787:8787 colofon-keeper
```

`keeper/.env.example` lists every variable; copy it to `keeper/.env` (git-ignored).

| Variable | Default | Use |
| --- | --- | --- |
| `KEEPER_IDENTITY` / `KEEPER_SECRET` | — | Key of the account that pays the fees (see `docs/keys.md`) |
| `NETWORK` | `testnet` | Network in `caatinga.artifacts.json` |
| `RPC_URL` | the network's public RPC | Soroban RPC |
| `ARTIFACTS` | `../caatinga.artifacts.json` | Where the contract IDs come from |
| `INTERVAL_MS` | `10000` | Interval between cycles |
| `BUMP_INTERVAL_SECS` | `86400` | `bump` frequency per plan |
| `PORT` | `8787` | API |
| `CORS_ORIGIN` | `*` | Origin allowed to read the API from a browser |
| `SMTP_URL` / `SMTP_FROM` / `NOTIFY_CONTACTS` | — | E-mail notices (`SMTP_URL` and `SMTP_FROM` are enough; the contacts file is optional). `smtps://user:pass@host:465`; the contacts file is `{"<plan id>": {"owner": "...", "guardians": ["..."]}}` |
| `DB_PATH` | `data/keeper.db` | Local state (SQLite) |
| `START_LEDGER` / `PLAN_IDS` | — | Where to start indexing / plans to follow even without an event |

## IDs from the Caatinga artifacts

No ID lives in the code or in `.env`. The keeper reads `caatinga.artifacts.json` at startup, rereads
it on every cycle and also when the file changes on disk (it watches the directory, to catch
Caatinga's atomic write). So:

- `ctg upgrade <contract>` (same ID, new WASM): the keeper records `wasm_upgraded` and carries on;
- `ctg deploy --upgrade` (new ID): the keeper records `contract_id_changed` and switches to the new
  ID without restarting;
- a broken or incomplete file is ignored and the previous version stays in effect.

## Reliability

| Requirement | How |
| --- | --- |
| **Idempotency** | (1) The decision always uses the state read from the blockchain in that cycle. (2) Each action has a `plan:action:marker` key (e.g. `5:execute:<grace_started>`) reserved in SQLite before sending; a completed or in-flight action is not resent. (3) The contracts refuse whatever does not fit: a duplicate submission, from another keeper instance for example, ends in `WrongState`, recorded as `skipped`. |
| **No resend after acceptance** | Once the network accepts the transaction, retries follow the same hash; it only resends if the transaction expired (60 s validity window) without making it into the ledger. Test: `invoke does not resend an accepted transaction when reading the result fails`. |
| **Retries** | Exponential backoff with jitter (0.5 s, 1 s, 2 s, 4 s; 5 attempts) for network and RPC errors. Contract errors are not retried: `#305 TooEarly` and `#308 ThresholdNotMet` become `waiting` and are re-evaluated on the next cycle; `#304 WrongState` becomes `skipped`. |
| **Failure of one plan** | Isolated: the other plans carry on. A cycle that fails entirely (RPC down) is recorded in `/health` and the next cycle resumes from the cursor. |
| **Upgrade with the service running** | See the demo below. |

## Demo (testnet)

```bash
node scripts/flaky-rpc.mjs                                     # terminal 1: proxy that takes the RPC "down"
(cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)   # terminal 2
scripts/demo-keeper.sh                                         # terminal 3
```

Result on 2026-12-04 02:15–02:19 UTC (plan 2, designated estate; logs in `docs/evidence/keeper-demo-v2.jsonl` and `docs/evidence/demo-keeper-v2.txt`):

| Time | What happened |
| --- | --- |
| 02:15:12 | Plan created; the proxy then takes the RPC down for 25 s |
| 02:15:27–02:15:49 | `retry` with backoff (0.4 → 1.1 → 2.5 → 4.1 s), two `tick_failed`; `/health` reports the error |
| 02:16:12 | RPC back; the keeper calls `start_grace` on its own (inactivity period over) |
| 02:16:27–02:16:37 | Two guardians confirm |
| 02:17:02 | `ctg upgrade trigger` with the keeper running: the keeper records `wasm_upgraded` (same contractId); `trigger.version()` now returns 3 |
| 02:17:17 | Grace period over; the keeper calls `execute` on the upgraded contract: Trigger → `vault.release` |
| 02:17:37–02:17:47 | Guardians designate the estate account |
| 02:19:07 | `claim_estate`: 100 TUSDC into the estate account (retried by hand after a client connection error) |

`start_grace` and `execute` were each sent once (`/actions`).

`scripts/demo-sweep.sh` (log in `docs/evidence/demo-sweep.txt`) shows the other automatic action: an
heir plan where nobody claims, and the keeper calling `vault.sweep` once after the claim window.

## Tests

```bash
npm test     # 19 tests, no network
```

Decision by state (deadline, warning, grace period, majority, invalid guardian), contract error
extraction, backoff, no retry on contract errors, action idempotency, reprocessed events without
duplicates, WASM and ID swap in the artifacts, broken artifacts file, and no resend after the
transaction has been accepted.

## Notice contacts and death reports

The owner and each guardian choose their own notice e-mail, with no operator-edited file:

- `POST /plans/:id/contact` `{address, email, signed_at, signature}`: the signature is SEP-53 (`Keypair.signMessage`, any Stellar wallet that signs messages) over `Colofon notices v1\nplan: …\naddress: …\nemail: …\nsigned_at: …`, valid for 10 minutes. The address must be the plan's owner or one of its guardians. A 6-digit code goes to the e-mail.
- `POST /plans/:id/contact/confirm` `{address, code}`: 15-minute code, 5 tries.
- `POST /plans/:id/report-death`: anyone may call it; it only e-mails the confirmed contacts (the owner is told to check in), once an hour per plan and 20 per hour overall. It changes nothing on the network, and a finished plan refuses it.
- `GET /plans/:id/contacts`: who has a confirmed contact. E-mail addresses are never returned or logged.

It needs `SMTP_URL` and `SMTP_FROM`; `NOTIFY_CONTACTS` is now optional. Confirmed contacts also get the existing check-in and grace notices. Addresses live in the local SQLite database in plain text, so protect `DB_PATH`.
