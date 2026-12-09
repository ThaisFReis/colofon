# Heir guide

For someone who has been named an heir in a Colofon plan. Testnet only: nothing here involves real money.
The plain-language version is on the heir screen of the app.

## What you need

1. **Your kit**, a file or a printed sheet the plan's creator gave you. It holds a secret that is yours alone.
2. **The plan number**, written in the letter or will that names the plan.
3. **A Stellar wallet** on your side, the same account whose address you gave the creator. The funds only
   reach the account written in your kit; switching wallets afterwards makes the kit useless.
4. **A computer or phone with a browser.** No terminal, no installation.

You never need to give anyone your recovery phrase. Nobody legitimate will ask for it.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Wait for the plan to be released | Nobody; guardians confirm and the grace period runs | See the plan number on the public page |
| Choose your kit (the file, or paste its text) | **You** | The heir screen of the app. The app builds the proof in your browser, in a few seconds, and checks it |
| Review the amount and account, then sign | **You**, with your wallet | The heir screen. The wallet shows the fee first |

## Where the secret goes

The kit's secret is read by the page to build the proof, in your browser. It is not sent to any server, not
saved in the browser and not logged. Whoever reads the kit learns your share. They **cannot redirect the
payment**: your destination account is part of what the proof commits to, so a proof built from your kit pays
only that account. Hand the kit over privately. If you do not trust the device you are using, do not use it
for this: see "Offline option" below.

## Offline option (for those who prefer it, or for a sealed kit)

A kit sealed to your own key cannot be opened by the page, and some people prefer that the secret never touch a
web page. The command-line generator in `tools/prove` builds the same two files on your own computer (Node.js 22+):
`cd tools/prove && npm ci && node prove.mjs <kit> [--key <key.pem>] --out ~/my-proof`. Then, on the heir screen, open
"I already have the proof files (advanced)" and load `proof.json` and `public.json`. A technical helper can do
this beside you; they need the kit and the plan number, never your wallet or recovery phrase.

Measured: a real proof was built and verified in headless Chromium in 1.3 s on a development machine
([`docs/evidence/browser-prove-20261209-043549.txt`](evidence/browser-prove-20261209-043549.txt)). Phones and older computers will be slower; the page tells you not to close it.

## If something goes wrong

- **Lost kit or secret:** the share cannot be claimed. After the claim window the executor can sweep the
  unclaimed rest to the estate account (see `zk-threat-model.md`, "Who sees what").
- **Plan not released yet:** claims open only after release; the app says so.
- **Wrong wallet:** connect the wallet whose address you gave the creator.
- **Not legal advice:** the on-chain rules do not replace the probate inventory (see `compliance.md`).
