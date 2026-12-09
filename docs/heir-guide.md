# Heir guide

For someone who has been named an heir in a Colofon plan. Testnet only: nothing here involves real money.
The plain-language version is on the heir screen of the app.

## What you need

1. **Your kit**, a file or a printed sheet the plan's creator gave you. It holds a secret that is yours alone.
2. **The plan number**, written in the letter or will that names the plan.
3. **A Stellar account** whose address you gave the creator when the plan was made. The funds only reach the
   account written in your kit; a different account afterwards makes the kit useless. The account must already
   exist and accept the plan's asset (see "The receiving account"). You only need a wallet to *sign* if the fee-free
   option is off.
4. **A computer or phone with a browser.** No terminal, no installation.

You never need to give anyone your recovery phrase. Nobody legitimate will ask for it.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Wait for the plan to be released | Nobody; guardians confirm and the grace period runs | See the plan number on the public page |
| Choose your kit (the file, or paste its text) | **You** | The heir screen of the app. The app builds the proof in your browser, in a few seconds, and checks it |
| Review the amount and account, then finish | **You** | The heir screen. Press "Claim my share, no signing and no fee": the Colofon service sends it and pays the fee (it never sees your secret and can only pay the account in the proof). If that option is not offered, or you prefer it, sign with your wallet; the wallet shows the fee first |

## The receiving account

The claim never creates an account and never adds a trustline, so the account you gave the creator must exist and,
for an asset other than XLM, already accept it. The screen tells you if it does not (an account that is also your
connected wallet can be set up from there). Setting up that account is the one step the app does not do for you.
A beginner can use any Stellar wallet app, created before the owner makes the plan;.
address unless the exchange states it supports Stellar smart-contract transfers and gives no memo requirement.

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

Measured end to end on testnet through the real heir screen, with no wallet and no fee for the heir: [`docs/evidence/e2e-heir-browser-20261209-014346.txt`](evidence/e2e-heir-browser-20261209-014346.txt).

Measured: a real proof was built and verified in headless Chromium in 1.3 s on a development machine
([`docs/evidence/browser-prove-20261209-043549.txt`](evidence/browser-prove-20261209-043549.txt)). Phones and older computers will be slower; the page tells you not to close it.

## If something goes wrong

- **Lost kit or secret:** the share cannot be claimed. After the claim window the executor can sweep the
  unclaimed rest to the estate account (see `zk-threat-model.md`, "Who sees what").
- **Plan not released yet:** claims open only after release; the app says so.
- **Wrong wallet:** connect the wallet whose address you gave the creator.
- **Not legal advice:** the on-chain rules do not replace the probate inventory (see `compliance.md`).
