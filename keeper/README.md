# Keeper, indexer and status API

Node service (TypeScript running directly on Node 24, no build step) that keeps inheritance plans
moving without any operator having power over the funds:

- **Indexer:** reads the `registry`, `trigger` and `vault` events (`getEvents`) from a cursor stored
  in SQLite; discovers plans through `plan_created`.
- **Keeper:** on each cycle, for each open plan, reads the on-chain state and calls what anyone can
  call: `trigger.start_grace` when the inactivity period ends, `trigger.execute` when the grace period
  ends with a majority of guardians, and `bump` on the three contracts once a day (this is where the
  code and instance rent is paid; see `docs/costs.md`). The verifier has no `bump` of its own, so the keeper also checks
  its TTL once per bump interval and renews it with the native extend operation when fewer than `VERIFIER_MIN_TTL_LEDGERS`
  are left (a read when it is healthy; about 33 XLM for a renewal on testnet, see `docs/costs.md`). Without this, after
  roughly 180 days the verifier is archived and every `claim_zk` fails until someone restores it.
- **Alerts:** logs, once per occasion, when the owner is close to the check-in deadline and when the
  guardians need to confirm, and e-mails them when SMTP is configured.
- **API** (read only): `GET /health`, `/contracts`, `/actions`, `/plans`, `/plans/:id`,
  `/plans/:id/events`. `/plans/:id` includes `estate` (the account the Vault can pay, or `null`) and
  `estate_proposal`; an unknown plan is `404`, an unreachable RPC `502`; the heirs root is left out.
  Responses allow any origin unless `CORS_ORIGIN` is set (set it when sponsored claims are on, see below). `/health` shows the RPC URL, so do not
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
| `CORS_ORIGIN` | `*` | Origin allowed to call the API from a browser. Set it to the app's origin in production, above all with sponsored claims on: the claim route spends the keeper's XLM, and with `*` any website can send it through its visitors. The keeper logs `sponsor_cors_open` at start when the route is on and this is unset. It is not authentication: `curl` ignores CORS, so the budget and the limits remain the real protection |
| `VERIFIER_MIN_TTL_LEDGERS` | `518400` (≈ 30 days) | Renew the verifier when its code or instance has fewer ledgers than this left |
| `VERIFIER_EXTEND_TO_LEDGERS` | `3000000` (≈ 173 days) | How far ahead a renewal extends it |
| `KEEPER_SPONSOR_DAILY_STROOPS` | `0` (off) | Daily fee budget for sponsored heir claims (a sponsored claim cost 877,598 stroops on testnet; `5000000` is five a day). Opt in by setting it: the route spends the keeper's XLM |
| `KEEPER_TRUST_PROXY` | unset | `1` reads the client address from `X-Forwarded-For` for rate limits. Set it only behind a proxy that overwrites that header |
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

## Sponsored heir claims ("gasless heir")

An heir with no XLM cannot pay the fee of `vault.claim_zk`. The keeper can pay it. `claim_zk` needs no signature and
the proof binds the recipient (the vault compares sha256 of the recipient with a public signal), so whoever submits a
proof can only pay the account that proof was made for. The keeper never receives a secret, only the Groth16 proof and
its public values.

`POST /plans/:id/claim-zk` with the output of `scripts/claim-args.mjs` plus the recipient:

```json
{ "recipient": "G... or C...", "bps": 2500, "nullifier": "123...", "proof": { "a": "<192 hex>", "b": "<384 hex>", "c": "<192 hex>" } }
```

`200 { ok, tx_hash, fee }` on success. Errors: `400` malformed field (strict: address strkey, `bps` 1 to 10000, canonical
nullifier below the BLS12-381 scalar field, exact hex lengths, no extra proof keys), `404` unknown plan, `409` already
claimed, not released or claim window closed, `422` the vault rejected the proof, `429` rate limit or budget,
`502` the network failed (nothing charged), `503` route off. `GET /sponsor` shows the budget and what is left today.

Abuse model. The only thing an attacker can spend is the keeper's fee, so:

1. The keeper simulates first. Anything the vault would reject (invalid proof, used nullifier) is refused with a 4xx and
   never sent, so it costs RPC time, not a fee.
2. Attempts are rate limited per client (10 an hour) and per plan (30 an hour), valid or not. The client is stored as an
   HMAC of the address under a secret generated once and kept in the keeper's database (a plain hash of an IPv4 address
   can be reversed by trying them all). A plan the keeper does not follow is refused with `404` before it counts against
   any plan, so rotating plan ids only runs into the per-client limit.
   Behind a proxy set `KEEPER_TRUST_PROXY=1`; otherwise `X-Forwarded-For` is ignored so it cannot be used to dodge the limit.
3. A daily budget (UTC day) caps the total. The estimate is reserved before sending, so concurrent requests cannot
   overspend, and replaced by the fee actually charged. A failed send keeps its reservation. When the budget is used up
   the answer is `429 FEE_LIMIT_EXCEEDED` and the heir claims with their own wallet or tries after 00:00 UTC; the share is
   not lost.
4. Each nullifier is sent once. Every sponsored claim is journalled in the actions table (`claim_zk_sponsored`, with
   `tx_hash` and `fee`) and shows in `GET /actions`.

What it does not do: it does not hide the heir. The recipient and the amount are public on chain, as with a claim signed
by the heir. The keeper operator also sees the recipient, the share and the client address in the same request, so an
operator can link an address to an heir; an heir who needs to avoid that claims with their own wallet. A keeper that is down or out of budget only removes the convenience.
