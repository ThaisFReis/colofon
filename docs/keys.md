# Key management

No secret is kept in the repository. This document lists each key, who holds it, what it
can do and how to rotate it.

| Key | Who holds it | Can | Cannot |
| --- | --- | --- | --- |
| **Owner** | The owner (wallet, ideally a smart wallet with a passkey) | Create and change the plan while active, deposit, withdraw before the release, check in, revoke | Touch the plan after execution |
| **Guardian** | Each guardian | Confirm the death during the grace period | Release funds alone (needs the majority and an expired grace period) |
| **Heir** | Each heir | Receive at the registered address; the ZK secret alone is not enough | — |
| **Keeper** | The keeper operator (anyone can run one) | Pay fees for `start_grace`, `execute`, `bump` | Move funds, change plans, choose a destination: these functions give no power to the caller |
| **Contract admin** | Whoever deployed (`heranca-titular` on testnet) | `upgrade` the contracts, `set_trigger` once only | — (this is the most sensitive key: see below) |
| **TUSDC issuer** | Testnet only (`heranca-emissor`) | Issue the test asset | — |

## Keeper

- **Where the secret lives:** in an environment variable (`KEEPER_SECRET`), in a CI or
  orchestrator secret, or in a local Stellar CLI identity (`KEEPER_IDENTITY`, stored in
  `~/.config/stellar/identity/`, outside the repository). The service does not write the secret to disk or
  to logs; `/health` shows only the public key.
- **Why the risk is low:** the keeper account only pays fees. If it leaks, the attacker can
  call `start_grace`/`execute`/`bump`, which anyone can already call and which the contract only
  accepts when the rules allow it. The maximum loss is the account's XLM balance.
- **Balance:** keep in the account only what is needed for fees and rent (`docs/costs.md`: ≈ 122 XLM per
  six-month renewal of the contracts on testnet). Alert when the balance drops below the minimum.
- **Rotation:** generate the new key (`stellar keys generate`), fund it, change `KEEPER_SECRET` or
  `KEEPER_IDENTITY`, restart the service, empty the old account. Nothing in the contracts changes: the
  keeper is not registered anywhere.
- **Multiple instances:** allowed. On-chain idempotency (`WrongState`) and the action key in the
  database prevent duplicate effects; in the worst case, one extra fee.

## Contract admin

Today (testnet) it is a single key. It can replace the code of any contract with
`ctg upgrade`, which includes code that releases funds. Before mainnet:

1. Multisig admin (e.g. 3 of 5) without the team as sole signer.
2. Upgrade with an announced timelock, so the owner can revoke and withdraw first.
3. Or disable upgrades after the audit.

## What never goes into git

`.gitignore` covers: `.demo/` (heir secrets generated in the demo), `circuits/**/input.json`
(proof input with the secret), `keeper/data/` (database and logs), `.env*`, `target/`, `node_modules/`.
`heir-tree` writes files containing secrets with 0600 permissions.
