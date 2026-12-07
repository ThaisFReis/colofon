# Heir guide

For someone who has been named an heir in a Colofon plan. Testnet only: nothing here involves real money.
The plain-language version is on the heir screen of the app.

## What you need

1. **Your kit**, a file the plan's creator gave you. It holds a secret that is yours alone.
2. **The plan number**, written in the letter or will that names the plan.
3. **A Stellar wallet** on your side, the same account whose address you gave the creator. The funds only
   reach the account written in your kit; switching wallets afterwards makes the kit useless.
4. **A computer** (to sign, and to generate the proof), and a **technical helper** if you do not use a terminal.

You never need to give anyone your recovery phrase. Nobody legitimate will ask for it.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Wait for the plan to be released | Nobody; guardians confirm and the grace period runs | See the plan number on the public page |
| Generate `proof.json` and `public.json` from the kit | **You, or your technical helper beside you** | A computer: `cd tools/prove && npm ci && node prove.mjs <kit> --out ~/my-proof` |
| Load both files and sign | **You**, with your wallet | The heir screen of the app |

If your wallet is on your phone, the app can offer WalletConnect on a computer (scan the QR code with the
phone wallet), when the deployment is configured with a project ID.

## The technical helper

The proof generator is a Node.js program, which is the only technical part of the flow.

- The helper needs the kit and the plan number. They do not need your wallet, your keys or your recovery phrase.
- Whoever reads the kit learns your share. They **cannot redirect the payment**: your destination account is
  part of what the proof commits to, so a proof built from your kit pays only that account.
- Hand the kit over privately and ask the helper to delete their copy afterwards.
- The helper does not sign anything. Signing is always done by you, in your wallet, which shows the fee first.

## If something goes wrong

- **Lost kit or secret:** the share cannot be claimed. After the claim window the executor can sweep the
  unclaimed rest to the estate account (see `zk-threat-model.md`, "Who sees what").
- **Plan not released yet:** claims open only after release; the app says so.
- **Wrong wallet:** connect the wallet whose address you gave the creator.
- **Not legal advice:** the on-chain rules do not replace the probate inventory (see `compliance.md`).
