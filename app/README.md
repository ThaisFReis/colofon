# Colofon · app (phase 1)

React + Vite, six screens: public plan page (T3), owner and check-in (T4), plan creation (T5), death
confirmation (T12), estate designation (T13) and payment to the estate (T18). The look follows the
landing page; `site/` is not changed. The interface is in Portuguese (pt-BR) only for now.

## Run

Node 24+, and the [Freighter](https://www.freighter.app/) extension set to **testnet** to sign.

```sh
cd app
npm ci
npm run dev -- --port 5173
```

Open http://127.0.0.1:5173. The screen and plan number live in the URL fragment, for example
`/#tela=publico&plano=1` (screens: `publico`, `titular`, `criar`, `confirmar`, `designar`,
`receber`). The app never asks for a private key.

Contract IDs come from `../caatinga.artifacts.json` (testnet). Reads use simulation without a
signature. Signing goes through Freighter, with the account and network checked before and after, and
the signed transaction must be the one that was prepared. Token symbol, precision and issuer come
from the asset contract; amounts are integers.

## History

Plan data does not depend on the keeper. The history uses `/api/plans/:id/events`, proxied in
development to `http://127.0.0.1:8787`: start the keeper (see its README) to see events. Without it
the app says the history is unavailable and still shows the on-chain summary. Rows indexed before the
keeper stored transaction hashes show only the ledger.

## Configuration

- `VITE_RPC_URL`: **testnet** RPC, default `https://soroban-testnet.stellar.org`.
- `VITE_KEEPER_API`: history API, default `/api`. If it is on another origin, the keeper must allow it
  (`CORS_ORIGIN`).
- `VITE_SITE_URL`: landing page address. By default Vite serves a copy of `site/` under `/site/`, and
  the build copies it to `dist/site/`.

The `/api` proxy exists only in development; in production, proxy it or set `VITE_KEEPER_API`.

## Recovering a transaction

The hash and method of a signed contract call are stored locally **before** it is sent. If the
response is lost or confirmation takes too long, new actions are blocked and the app offers to look the
hash up; nothing is resubmitted automatically. The ID of a new plan is saved before the deposit, so a
failed deposit can be resumed from the owner screen instead of creating another plan.

## Checks

```sh
npm test            # domain, argument encoding, transaction recovery (no network)
npm run test:ui     # server-side rendering of the six screens
npm run build       # type check and production build
```

`npm run build:preview` builds without the wallet package, for environments that cannot install it.
It does not simulate a wallet and must not be used to validate anything that signs.

### Verified on testnet (2026-12-04)

With Freighter, by hand: create and deposit, check-in, extra deposit, death confirmation, estate
designation and payment to the estate
([`3020d6ea…`](https://stellar.expert/explorer/testnet/tx/3020d6ea7a8001628ae82aa6b76133b1e8d179cf49f17b1391d535fd57c6166e)).
The plan used for the last three steps was created from the command line with periods of minutes.

Not tested by hand: contest and proposal replacement, trust destination, the "create trustline"
button, a cancelled signature, switching account or network, small screens and keyboard navigation.

## Not in this phase

Heir kit and ZK proof, `sweep` from the interface, editing, closing, withdrawal, notifications and the
PDF report.
