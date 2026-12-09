# Colofon · app

React + Vite, seven screens: public plan page (T3), owner and check-in (T4), plan creation (T5), death
confirmation (T12), estate designation (T13), the heir's private claim (T15) and payment to the estate,
including the sweep of unclaimed shares (T18). The look follows the
landing page; `site/` is not changed.

## Languages

The interface is available in Portuguese (pt-BR) and English, switched in the header. A `?lang=pt` or
`?lang=en` link wins over the saved choice, which wins over the browser language (Portuguese browsers
get Portuguese, everyone else English). Both texts sit side by side where they are used, as
`L('pt', 'en')` from `src/i18n.ts`. In English only a dot is accepted as the decimal mark, so `1,000`
is refused instead of being read as 1. The screen and parameter names in the URL stay in Portuguese in
both languages, so existing links keep working.

## Run

Node 24+, and the [Freighter](https://www.freighter.app/) extension set to **testnet** to sign.

```sh
cd app
npm ci
npm run dev -- --port 5173
```

The landing page is at http://127.0.0.1:5173 and the app at http://127.0.0.1:5173/app/. The screen and plan number live in the URL fragment, for example
`/app/#tela=publico&plano=1` (screens: `publico`, `titular`, `criar`, `confirmar`, `designar`,
`parte`, `receber`). The app never asks for a private key.

Contract IDs come from `../caatinga.artifacts.json` (testnet). Contract reads go through
[`@caatinga/client`](https://caatinga.xyz/docs/client/caatinga-client) with the bindings in
`../bindings` (`src/contracts.ts`); they need no wallet. Token queries use plain simulation, since each
plan chooses its asset. Signing does not use the client: `src/chain.ts` journals every transaction
before sending it. `package.json` overrides the client's optional Freighter peer (see
[`../docs/friction-log.md`](../docs/friction-log.md)). Signing goes through Freighter, with the account and network checked before and after, and
the signed transaction must be the one that was prepared. Token symbol, precision and issuer come
from the asset contract; amounts are integers.

## Heir claim

The heir chooses their kit (a file, or pasted text) and the app builds the Groth16 proof in the browser with
`snarkjs`, loaded only on this screen, from the circuit files served under `circuit/`. The kit is read in
memory, never stored or sent, and the proof is verified against the verification key before anything is
signed. Proof files made elsewhere (`tools/prove`, the offline option, or a sealed kit) can still be loaded under
"advanced"; the app refuses a file that holds the secret there. Before asking for a signature the app checks the plan number, the root, the recipient bound to the
proof, the nullifier, the remaining balance and the recipient's trustline. The proof itself is verified
by the contract. The claim can be sent fee-free through the keeper (`POST /plans/:id/claim-zk`, offered when its
`GET /sponsor` says there is budget, see `src/sponsor.ts`) or signed with any wallet; either way the Vault only
pays the account in the proof. Creating a private
plan from the app is not supported yet.

## History

Plan data does not depend on the keeper. The history uses `/api/plans/:id/events`, proxied in
development to `http://127.0.0.1:8787`: start the keeper (see its README) to see events. Without it
the app says the history is unavailable and still shows the on-chain summary. Rows indexed before the
keeper stored transaction hashes show only the ledger.

## Configuration

- `VITE_RPC_URL`: **testnet** RPC, default `https://soroban-testnet.stellar.org`.
- `VITE_KEEPER_API`: history API, default `/api`. If it is on another origin, the keeper must allow it
  (`CORS_ORIGIN`).
- `VITE_SITE_URL`: landing page address. By default it is `../index.html`: Vite serves `site/` at the
  root, and the build writes it to `dist/` with the app in `dist/app/`. Publish the whole `dist/`.

The `/api` proxy exists only in development; in production, proxy it or set `VITE_KEEPER_API`.

## Recovering a transaction

The hash and method of a signed contract call are stored locally **before** it is sent. If the
response is lost or confirmation takes too long, new actions are blocked and the app offers to look the
hash up; nothing is resubmitted automatically. The ID of a new plan is saved before the deposit, so a
failed deposit can be resumed from the owner screen instead of creating another plan.

## Checks

```sh
npm test            # domain, argument encoding, transaction recovery (no network)
npm run test:ui     # server-side rendering of the screens
npm run build       # type check and production build
```

`npm run build:preview` builds without the wallet package, for environments that cannot install it.
It does not simulate a wallet and must not be used to validate anything that signs.

### Verified on testnet (2026-12-04)

With Freighter, by hand: create and deposit, check-in, extra deposit, death confirmation, estate
designation and payment to the estate
([`3020d6ea…`](https://stellar.expert/explorer/testnet/tx/3020d6ea7a8001628ae82aa6b76133b1e8d179cf49f17b1391d535fd57c6166e)).
The plan used for the last three steps was created from the command line with periods of minutes.

The heir screen was exercised in headless Chromium at 390px with real proofs (valid, wrong account,
already claimed, file with the secret). A claim built by the app's code and signed by a command line
identity was accepted on testnet
([`f20151a7…`](https://stellar.expert/explorer/testnet/tx/f20151a7d80751cf6b568050cf14476b8f75d4cfc0c9ac3c78278c1ac900d2eb)).

With Freighter, by hand: an heir claimed 60 TUSDC with a proof
([`f3c21083…`](https://stellar.expert/explorer/testnet/tx/f3c21083ed1bca9ef0893fbd3efbd2aef4fd8796288cc8eab8376fd34cb53415))
and the unclaimed rest of another plan was swept to the estate account
([`6b82143b…`](https://stellar.expert/explorer/testnet/tx/6b82143b09b4b52b9e57571532a1c21c628275c16a541f39fb84d493686d2544)).

Not tested by hand: contest and proposal replacement, trust destination, the "create trustline"
button, a cancelled signature, switching account or network, other screens at small sizes and keyboard
navigation.

## Not in this phase

Heir kit and proof generation in the browser, creating a private plan, editing, closing, withdrawal, notifications and the
PDF report.

## Signing with the wallet on your phone (WalletConnect)

Stellar Wallets Kit includes WalletConnect: on a computer, choose "WalletConnect" when connecting and
scan the QR code with a mobile wallet. It is enabled only when a free Reown project ID is set at build
time (`VITE_WALLETCONNECT_PROJECT_ID=...`, from dashboard.reown.com); without it the option is not
offered and the app says to sign with a wallet installed on the computer. Testnet only
(`stellar:testnet`). Not yet tested end to end with a real phone wallet.

## Nido passkey wallet (experimental)

[Nido](https://github.com/nidohq/nido) is a smart account you open with Face ID, Touch ID or a security
key (no seed phrase). Set `VITE_NIDO_BASE=https://test.nido.fyi` at build time and it appears in the
wallet picker; unset, it is not offered and adds nothing to the bundle. A Nido account is a contract
(a `C...` address), so it cannot be a classic transaction source: also set `VITE_NIDO_SIM_SOURCE` to
a funded public `G...` account that only pays fees. The flow is **not verified with a real passkey
ceremony** from this app; the headless run in [`tools/nido`](../tools/nido) is, and
[`docs/nido-integration.md`](../docs/nido-integration.md) says exactly what was and was not proven.

## Account: several wallets and a passkey

The "My account" screen can link up to 8 wallets and shows the plans of all of them in one list. The list is
kept in this browser only (`colofon:profile` in localStorage); no server knows which wallets belong together,
which keeps the heirs' privacy intact. Signing is always done by the wallet that holds the role: a plan that
belongs to a linked wallet that is not connected shows "To sign, connect the wallet G…".

An optional **passkey** (WebAuthn, created on the device) locks the linked list: after it is set, the list opens
only after the device verifies the user. It is a local access lock, **not** a Stellar account: it signs nothing,
and nothing is verified by a server (the list holds public addresses only). Using a passkey as the Stellar
wallet itself (a Soroban smart account) is future work. Sign-in on another device means linking again.
Code: `src/profile.ts` (tested in `test/profile.test.ts`), `src/passkey.ts`.

For private assistance, set `VITE_SUPPORT_URL` to the support team's verified
`mailto:` address or private HTTPS contact form before building the app.
The help screen also identifies GitHub as a public channel for technical issues.

## Content-Security-Policy

`npm run build` adds a policy to `dist/app/index.html` (`scripts/csp.mjs`, tested in `test/csp.test.ts`), built from the same
`VITE_*` variables the app reads (`VITE_RPC_URL`, `VITE_KEEPER_API`, `VITE_NIDO_BASE`). Hosts the policy does not know, for
example a WalletConnect relay, go in `VITE_CSP_EXTRA_CONNECT` (space-separated `https://` or `wss://` origins). `COLOFON_NO_CSP=1`
builds without it. After changing hosts or wallets, run the browser gate (`node scripts/browser-csp.mjs`, see its header)
and connect a real wallet by hand: headless Chromium cannot exercise an extension, WalletConnect or Nido.
