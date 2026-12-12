# Heir guide

For someone who has been named an heir in a Colofon plan. Testnet only: nothing here involves real money.
The plain-language version is on the heir screen of the app.

## What you need

1. **Your kit**, a file or a printed sheet the plan's creator gave you. It holds a secret that is yours alone.
2. **The plan number**, written in the letter or will that names the plan.
3. **A receiving account** whose address you gave the creator when the plan was made. The funds only reach the
   account written in your kit; a different account afterwards makes the kit useless. For most people the simplest
   one is a **passkey account** (see "The receiving account"): no recovery phrase and nothing to set up for the asset.
   You only need a wallet to *sign* if the fee-free option is off.
4. **A computer or phone with a browser.** No terminal, no installation.

You never need to give anyone your recovery phrase. Nobody legitimate will ask for it.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Wait for the plan to be released | Nobody; guardians confirm and the grace period runs | Enter the plan number on the heir screen; it says when claims open |
| Choose your kit (the file, or paste its text) | **You** | The heir screen of the app. The app builds the proof in your browser, in a few seconds, and checks it |
| Review the amount and account, then finish | **You** | The heir screen. Press "Claim my share, no signing and no fee": the Colofon service sends it and pays the fee (it never sees your secret and can only pay the account in the proof). If that option is not offered, or you prefer it, sign with your wallet; the wallet shows the fee first |

## The receiving account

The claim never creates an account, so the account must exist **before the owner makes the plan**: its address goes
inside your share. There are two kinds, and the first is meant for people who know nothing about blockchains.

**A passkey account (recommended).** A smart account (its address starts with `C`) that you open with your face,
fingerprint or the phone's screen lock, with no recovery phrase. It holds the plan's asset directly, so it needs no
trustline and no XLM, and with the fee-free option you never touch a fee. On testnet, Nido offers one at
`https://test.nido.fyi` ("Get started", then "Set up with your face"). Give the creator the `C…` address it shows.

What is proven and what is not:
- **Proven on testnet:** an heir whose receiving account is a smart account received 60% of a 1,000 TUSDC plan with
  no trustline, no XLM and no fee: the keeper sent the claim and paid 1,184,411 stroops
  (plan 25, tx `34203c0769951f5f766f5469a6b0383b62d5ccaf51dc2ebf3bf310d1babc5889`;
  [`evidence/smart-account-heir-20261209-155113.txt`](evidence/smart-account-heir-20261209-155113.txt) creates the
  account and the plan, [`evidence/smart-account-heir-20261209-181639.txt`](evidence/smart-account-heir-20261209-181639.txt)
  is the claim). Reproduce with `PLAN_ID=<next id> scripts/demo-smart-heir.sh`.
- **Not proven:** that account was a Nido-shaped contract created by `tools/nido/make-account.mjs` with a software
  P-256 key, not through Nido's page with a real passkey. Creating one in a headless browser with a virtual
  authenticator stopped at Nido's "No account found in this link" (2026-12-09). Try it once on your own phone before
  relying on it. If you lose the passkey and Nido's recovery, the share in that account is lost.

**A classic account (starts with `G`).** Any Stellar wallet app. It must be funded with XLM and, for an asset other than
XLM, have a trustline for it before the claim; the screen tells you if it does not (an account that is also your
connected wallet can be set up from there).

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
