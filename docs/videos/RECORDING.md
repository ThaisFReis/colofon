# Recording runbook (4 videos, deadline 10/12 at 20:00)

Scripts: [`zk.md`](zk.md), [`multi-contract.md`](multi-contract.md), [`payments.md`](payments.md),
[`backend.md`](backend.md). Common opening and checklist: [`README.md`](README.md). This file is the order of work.

## Order and time boxes

| # | When | Video | Why this order |
| --- | --- | --- | --- |
| 1 | 08/12 morning | **ZK** (rendered video exists: re-record the terminal parts, check the palette) | Highest-chance track; the old render uses the "Caatinga at night" palette |
| 2 | 08/12 afternoon | **Multi-Contract** (`ctg status --strict` must be on screen, green) | Second priority |
| 3 | 09/12 morning | **Payments** | Reuses `e2e-zk.sh` and `demo-keeper.sh` output |
| 4 | 09/12 afternoon | **Backend** | Needs three panes and a live upgrade; the longest demo (~2 min of waiting) |
| – | 09/12 evening | Upload, replace links, anonymous-tab check | Never on the last day |

Keep a full spare run for each. Submit on the morning of 10/12.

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

Optional but strong in the human-facing videos: the app on testnet with the testnet banner, and the heir
screen showing the technical-helper box ([`../heir-guide.md`](../heir-guide.md)). Test the WalletConnect QR
flow once before putting it on screen; if it is not configured, skip it.

## After recording

1. Export each video ≤ 3:00, 1080p, with pt-BR narration and English subtitles burned in or as a sidecar.
2. Upload as **unlisted** (YouTube or Vimeo). Open each link in an anonymous window and confirm it plays.
3. Put the four URLs in `docs/bounties/*.md` and the README, replacing every `<VIDEO_URL>`:

```bash
grep -rn "VIDEO_URL" docs README.md     # must print nothing when done
```

4. Commit, merge, tag the release, and submit each track with a description saying which part is judged
   there (ZK: circuit and threat model; Multi-Contract: wiring and risks; Payments: failures, costs,
   compliance; Backend: keeper, upgrade, keys).
5. Last check, in an anonymous window: repository, video, contract IDs and explorer links.
