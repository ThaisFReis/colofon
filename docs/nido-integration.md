# Passkey smart accounts (Nido)

[Nido](https://github.com/nidohq/nido) (Apache-2.0) is a Soroban smart account opened with a passkey
(Face ID, Touch ID or a security key) instead of a seed phrase. We studied it and adopted five ideas.
This page says what each one is, what was **proven on testnet**, and what was **not**.

## What we proved (testnet, 2026-12-08)

`tools/nido/e2e.mjs` creates a Nido account and uses it as the **owner** of a plan, with no change to
any Colofon contract. It signs with a software P-256 key shaped like a WebAuthn assertion, which the
on-chain verifier accepts exactly as it accepts a real authenticator (this is how Nido tests its own
accounts). It does **not** exercise a browser, a real authenticator or Nido's popup.

Run: `cd tools/nido && npm ci && node e2e.mjs` (about 3 minutes; friendbot funds everything).

| Step | Signer | Transaction |
| --- | --- | --- |
| Create the account `CDLG6K5C…JRNN` | setup key | (factory `create_account`) |
| `apply_doc`: install rules | passkey | `fe5ca3cf65484a1bd118ac62dd01ae5ed57abf967148077a643f63a97e01773f` |
| `registry.create_plan` (plan 20, owner = the account) | passkey, via `execute` | `23eb1daddf21482a96f1847a9aae27e13e066eef0743fd17e4a00e65dd038674` |
| `vault.deposit` of 5 XLM from the account | passkey, two auth contexts | `c6df6e312b89161044bd6e8de7608e5ac6d67581d2cf84b361f4aaba1600c740` |
| `vault.deposit` of 2 XLM by an **agent key** | scoped session rule | `3c395b43f1bc0c030aeb1e6daf9f6fbe792f31b5ec20c716463392a58092e73b` |
| A second 2 XLM by the agent | refused (cap of 3 XLM per day) | `Auth, InvalidAction` in simulation |
| `trigger.check_in` by the agent | refused (no rule) | `Auth, InvalidAction` in simulation |
| `trigger.check_in` by the owner | passkey, via `execute` | `31c695f9a15af8dfc3d588f1ba59ee6548bb91c74d177be4dbf13922c2f7c3cc` |
| `start_grace`, `confirm_death`, `execute` | anyone, guardian, anyone | `fa8c68ef…6e96`, `aece9ac6…feac`, `e8dab428…2c9d` |
| `vault.claim_estate` pays the Trust account 7 XLM (5 + 2) | anyone | `e224b56c433fc77e514e0b8e3221620f961d6212e4c723719a7a082fc195243a` |

## Sponsored heir claim (testnet, plan 21)

`scripts/demo-sponsored-claim.sh` builds a plan with two heirs (60/40), releases it, and has heir 1 claim
through the keeper's `POST /plans/21/claim-zk`. Run: `PLAN_ID=<next registry id> scripts/demo-sponsored-claim.sh`.

| Step | Answer |
| --- | --- |
| Tampered proof | `422`, refused by the simulation; no transaction sent, no fee |
| Valid proof | `200`, tx `8bafe392030a803810abed2551782c2031eeb2bc8fb2f69295e659c919713dff`, fee 877,598 stroops |
| Same proof again | `409`, nullifier already used |

The heir's XLM balance did not change (99,999,160,742 before and after); the keeper's fell by exactly the fee;
the heir's TUSDC rose by 60% of the deposit. `GET /actions` journals it as `claim_zk_sponsored`, and
`GET /sponsor` shows 877,598 of the 5,000,000 daily budget spent. The heir here already had a funded account
with a trustline; a claim never creates either, so "gasless" means the heir pays no fee, not that an account
with no XLM can receive an asset that needs a trustline.

## A smart account as the heir's receiving account (testnet, plan 25)

`scripts/demo-smart-heir.sh` makes the heir's receiving account a Nido-shaped smart account (`C…`), created before the
plan by `tools/nido/make-account.mjs`, and has that heir claim through the keeper's sponsored route. The leaf binds
`sha256(Address XDR)`, which is defined for `C…` addresses as for `G…` ones, and a contract address holds a classic
asset as a contract balance, so the heir needs no trustline and no XLM.

| Step | Answer |
| --- | --- |
| Heir 1 account | `CCSZEKFR3X4EOJKISKWJAFGGQZ7ATFVIXMPMRIVPOL243IL6LAJYUM4E`, no trustline, no XLM |
| Tampered proof | `422`, refused by the simulation; nothing sent |
| Valid proof | `200`, tx `34203c0769951f5f766f5469a6b0383b62d5ccaf51dc2ebf3bf310d1babc5889` (ledger 6165488, source = keeper), fee 1,184,411 stroops |
| Same proof again | `409`, nullifier already used |
| Heir 1 TUSDC | 0 → 6,000,000,000 (60% of 1,000 TUSDC) |

Evidence: [`evidence/smart-account-heir-20261209-155113.txt`](evidence/smart-account-heir-20261209-155113.txt)
(account, plan, release) and [`evidence/smart-account-heir-20261209-181639.txt`](evidence/smart-account-heir-20261209-181639.txt)
(claim). Not proven: creating the account through Nido's page with a real passkey (see "What is not proven").

## How a Nido account calls Colofon

- **The default rule is scoped to the account itself.** The passkey cannot call another contract
  directly. It calls `account.execute(target, function, args)`, and the target sees the account as the
  direct caller, so `owner.require_auth()` is satisfied. `create_plan` and `check_in` work this way.
- **One rule per authorization context.** `vault.deposit` moves tokens, so the transaction has two
  contexts (`vault.deposit` and `token.transfer`). Without a rule that covers `transfer` on the plan
  asset, a deposit from the account is refused (`Auth, InvalidAction`). The fix is one more rule in
  the account's policy document, installed with `apply_doc`.
- **Rule ids are not contiguous.** Re-applying a document replaces rules and skips ids (we saw `0, 1, 3, 4`).
  Always read them from the account's `configuration()`; never hard-code them.
- **The fee payer never authorizes.** The transaction source is any funded G account. The account's
  authorization lives in the auth entry, so a relayer or a keeper can pay the fee.
- **Two ways to pull money that we tested.** (1) a rule on the token, as above (adopted); (2) the
  account approves the vault with `approve` and the vault pulls with `transfer_from` (works on testnet,
  but needs a vault change and an extra transaction, so not adopted).

## The five ideas, and where each stands

| # | Idea from Nido | What we did | Status |
| --- | --- | --- | --- |
| 1 | **Sessions: scoped keys with a cap** | An agent key may only `vault.deposit` up to a cap per day, for a year. It can never check in. | Proven on testnet (table above) |
| 2 | **Fees paid by someone else** | The keeper can submit an heir's `claim_zk` and pay the fee, behind a daily budget, rate limits and a simulation before any send | **Proven on testnet** (plan 21, below). Off by default (`KEEPER_SPONSOR_DAILY_STROOPS`) |
| 3 | **Review every call before signing** | The app lists each contract call the transaction authorizes, including the token transfer a deposit performs, and refuses a target outside the four Colofon contracts and the plan asset | Unit and UI tested |
| 4 | **An audit package** | [`audit-scope.md`](audit-scope.md): scope, who is trusted with what, properties with their tests, known limits | Written; properties P10 and P11 point at this page |
| 5 | **Passkey sign-in** | The app accepts `C...` addresses and offers Nido in the wallet picker when `VITE_NIDO_BASE` is set | **Not verified with a real passkey.** Flag-gated, experimental |

### Why the agent can never check in

A check-in is the owner's proof of life. If a keeper or an agent could give it, a plan would never
trigger, and the dead-man's switch would be a lie. So the rule set grants a session key `deposit` only.
We first imagined a "keeper that checks in for you" and dropped it for this reason.

## What is not proven

- **Creating an heir's account on Nido's page.** A headless Chromium with a WebAuthn virtual authenticator reached
  `test.nido.fyi/new-account/?setup=1` and stopped at "No account found in this link" (2026-12-09). The plan 25 heir
  account was created by `tools/nido/make-account.mjs` instead.

- **No real passkey ceremony from the app.** The Nido popup, `getAddress` and `signTransaction` were
  never run. Nido's own sign page selects a single rule id (the admin rule), so a direct
  `create_plan` or `check_in` through the kit probably fails on the account's rules. Our headless run
  works because it wraps calls in `execute` and names one rule per context itself.
- The app's smart-account signing (`sendSmart`) completes only if the wallet submits the transaction
  and returns `submitted: true`; if it returns just a signed XDR, the app stops with an error and never broadcasts.
- **Published SDK versus the repository version (compared 2026-12-08, repository at `030df2e`).**
  `@nidohq/stellar-wallets-kit-module` 0.1.0 imports exactly one thing from `@nidohq/passkey-sdk`,
  `isContractId`, and that function is byte for byte the same in the published 0.1.0 and in the
  repository (a 56-character string starting with `C`). The module never signs: the passkey ceremony runs
  on Nido's own page. So the module is compatible with what we ported from. The two SDKs are otherwise
  very different, although both say `0.1.0`: the published one has 69 exports and predates Perch (no
  `perch` namespace, no policy documents), and its `computeAuthDigest(payload, ruleIds)` takes no account
  address and would compute a **wrong digest** for current accounts, which sign
  `computeAuthDigest(account, payload, ruleIds, scheme)`. Never sign with the published SDK;
  `tools/nido` ports the repository version. The published SDK also pins `@stellar/stellar-sdk` 15,
  while we use 17.5, so npm installs a second copy under the module; it does not reach the bundle
  (the Nido chunk is 23.5 KB, loaded only when `VITE_NIDO_BASE` is set, and absent otherwise).
- Nido's testnet contract addresses (`tools/nido/lib.mjs`) come from their `DEPLOYED.md` and can change.
- The relayer, the recovery (guardians and ZK recovery kit) and the subdomain isolation of Nido were not
  used. Nido's own audit status: its ZK delta is stated as not yet audited.

## Attribution

`tools/nido/lib.mjs` ports small pieces of Nido's `passkey-sdk` (setup-key binding, WebAuthn-shaped
assertion, auth-payload injection), Apache-2.0. Test and demo use only.
