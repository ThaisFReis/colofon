# Recording runbook (4 videos, deadline 13/12 at 00:00)

Scripts: [`zk.md`](zk.md), [`multi-contract.md`](multi-contract.md), [`payments.md`](payments.md),
[`backend.md`](backend.md), plus the shared app segment [`heir-app.md`](heir-app.md). Common opening and checklist:
[`README.md`](README.md). This file is the order of work.

Narration length, counted from the scripts (pt-BR, 150 words per minute, common opening not included, about 0.4 min):
ZK 2.45, Multi-Contract 2.29, Payments 2.25, Backend 2.19. ZK is the tightest: time it aloud and use its "cut" note.

## Order and time boxes

| # | When | Video | Why this order |
| --- | --- | --- | --- |
| 0 | 09/12 evening | Prepare: pull `main`, keeper with the sponsor on, app dev server, dry run of [`heir-app.md`](heir-app.md) | The app segment is the one thing the jury review said was missing |
| 1 | 10/12 morning | **ZK** (includes the app segment) | Strongest track; the old render shows no app |
| 2 | 10/12 afternoon | **Multi-Contract** (`ctg status --strict` on screen, green) | Second priority |
| 3 | 11/12 morning | **Payments** | Reuses `e2e-zk.sh` and `demo-keeper.sh` output |
| 4 | 11/12 afternoon | **Backend** | Three panes and a live upgrade; about 2 min of waiting |
| – | 12/12 | Upload, replace every `<VIDEO_URL>`, anonymous-tab check, submit each track | Never on the last day: the deadline is the night of 12/12 |

Keep a full spare run for each. If a video cannot be finished, submit the others with a working link rather than
all four late: a missing link is the one thing that can remove a submission before it is judged.

## Before the first take

```bash
git checkout main && git pull
(cd app && npm ci) ; (cd keeper && npm ci) ; (cd tools/prove && npm ci)
npm test                                        # run BEFORE `ctg zk build`: that overwrites contracts/verifier/src/vk.rs
npx ctg status --network testnet --strict       # must exit 0
for k in heranca-titular heranca-keeper heranca-guardiao1 heranca-guardiao2 heranca-guardiao3 heranca-emissor heranca-espolio; do stellar keys address $k; done   # all exist
stellar keys fund heranca-titular --network testnet      # warm the accounts (the Friendbot is slow at peak)
```

Hide secrets: `PS1='$ '`, never run `stellar keys show`, no env var with `SECRET` on screen.

## Per video: commands to capture

| Video | Take these terminal blocks (record separately, speed up in editing) |
| --- | --- |
| ZK | `scripts/test-circuit.sh` (8 lines `ok`); `PLAN_ID=<next id> scripts/e2e-zk.sh` (valid claim accepted, forged rejected, replay rejected); `cd contracts/vault && cargo test` (22 pass) |
| Multi-Contract | `npx ctg status --network testnet --strict`; `docs/architecture.md` diagram in the browser; `cd contracts/trigger && cargo test`; `PLAN_ID=<n> scripts/e2e-zk.sh` |
| Payments | `PLAN_ID=<n> scripts/e2e-zk.sh` (TUSDC, trustline failure and revert); `scripts/demo-keeper.sh` last block (`claim_estate`); `npx ctg estimate deploy vault`; `docs/costs.md`; `docs/compliance.md` ("What this project does not claim") |
| Backend | Three panes: `node scripts/flaky-rpc.mjs` / keeper with `RPC_URL=http://127.0.0.1:8001` / `scripts/demo-keeper.sh`; then `curl localhost:8787/actions`; `docs/evidence/keeper-crash-restart.txt`; bump `trigger.version()` before recording so the upgrade changes the WASM |

The app on screen is no longer optional for ZK: use [`heir-app.md`](heir-app.md). If a wallet is shown, test it first with the
CSP build active (WalletConnect/Nido hosts go in `VITE_CSP_EXTRA_CONNECT`); if it is not configured, skip it.

## After recording

1. Export each video ≤ 3:00, 1080p, with pt-BR narration and English subtitles burned in or as a sidecar.
2. Upload as **unlisted** (YouTube or Vimeo). Open each link in an anonymous window and confirm it plays.
3. Put the ZK video URL in `docs/bounties/zk-privacy.md` and the README, replacing every `<VIDEO_URL>` there
   (the archived pages in `docs/archive/other-tracks/` keep theirs):

```bash
grep -rn "VIDEO_URL" docs README.md --exclude-dir=archive     # must print nothing when done
```

4. Commit, merge, tag the release, and submit each track with a description saying which part is judged
   there (ZK: circuit and threat model; Multi-Contract: wiring and risks; Payments: failures, costs,
   compliance; Backend: keeper, upgrade, keys).
5. Last check, in an anonymous window: repository, video, contract IDs and explorer links.
