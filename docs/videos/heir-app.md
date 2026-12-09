# Shared segment · the heir in the app (about 20 s)

Used in the ZK video (main), and as an optional insert in Payments. It shows the part the jury review
said was missing: the app on screen, an heir with no terminal and no wallet.

## Prepare (not on camera)

Use a plan that is already released, so the segment is only the heir's part. Plan 24 on testnet has heir 2 (40%)
unclaimed, with its kit in `.demo/browser24/` (git-ignored). A fresh plan costs about 0.9 XLM of testnet funds
(`PLAN_ID=<next> scripts/e2e-heir-browser.sh`); ask before spending.

1. Keeper with the sponsor on and the app's origin allowed:
   `KEEPER_SPONSOR_DAILY_STROOPS=5000000 CORS_ORIGIN=http://127.0.0.1:5173 ...` (see `keeper/README.md`).
2. App: `cd app && VITE_KEEPER_API=http://127.0.0.1:8790 npm run dev -- --host 127.0.0.1`.
3. Open the heir screen in a clean browser profile: no wallet extension, nothing connected. Zoom to 125%.
4. Have the heir's kit file ready on the desktop, named `kit-herdeiro.json` (not the folder `.demo`).
5. Do a dry run first. The fee-free button only appears if the keeper answers `GET /sponsor` with `enabled: true`.
   If it does not appear, the sponsor is off: fix it before recording, do not claim "no fee" on camera.

## Shots

| Time | Screen | Narration (pt-BR) | EN subtitle |
| --- | --- | --- | --- |
| 0:00-0:05 | Heir screen, plan number typed, status "released" | O herdeiro não precisa de terminal nem de carteira. | The heir needs no terminal and no wallet. |
| 0:05-0:10 | Choose the kit file; the amount and account appear | Ele escolhe o arquivo do kit. | They pick the kit file. |
| 0:10-0:15 | "Building your proof" for a few seconds, then "checked" | O navegador gera a prova em segundos, e o segredo não sai da página. | The browser builds the proof in seconds, and the secret never leaves the page. |
| 0:15-0:20 | Press "Claim my share, no signing and no fee"; success with the tx link | Um clique, e a parte chega, sem taxa para ele. | One click, and the share arrives, with no fee for them. |

Then cut to stellar.expert for the claim tx for 3 seconds: `claim_zk`, source account = the keeper, not the heir.

## Say honestly (one line, on screen or spoken)

"Testnet. The service pays the fee while its daily budget lasts; the heir can also sign with their own wallet."

## Do not show

`.demo/`, the kit file's contents, the paste box with a real kit in it, any wallet extension popup.
Measured behind this segment: [`../evidence/e2e-heir-browser-20261209-014346.txt`](../evidence/e2e-heir-browser-20261209-014346.txt)
(heir 1 received 600 TUSDC, XLM balance unchanged) and
[`../evidence/browser-prove-20261209-043549.txt`](../evidence/browser-prove-20261209-043549.txt) (proof in 1.3 s on a development machine;
phones will be slower, so show the real wait, do not cut it to look instant).
