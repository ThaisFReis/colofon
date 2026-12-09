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

### Threat model of the keeper key

| If the key... | Then | Because |
| --- | --- | --- |
| leaks | the attacker can spend the account's XLM and send `start_grace`/`execute`/`bump` | those three calls give the caller no power over funds or destination, and the contracts reject them unless the rules allow them (`WrongState`, `TooEarly`); check it with `contracts/vault` test `only_trigger_can_release` and the keeper's `decide` tests |
| is lost | the plans stop being advanced by *this* keeper until another instance starts | any account can run a keeper; nothing on chain refers to this one |
| is stolen and used to flood | the cost is the account's balance, not the plans | the keeper is not an admin of anything |

- **Paying account:** the same key. It is a plain Stellar account that holds only fee money; never
  use the owner, a guardian, an heir or the contract admin as the keeper.
- **Minimum balance:** alert before the balance can no longer cover the next bump: the six-monthly code and instance
  rent in `docs/costs.md` is paid from this account, so size it from that table.
- **Configuration:** copy `keeper/.env.example` to `keeper/.env` (git-ignored) or inject the variables
  from the orchestrator; `KEEPER_SECRET` is read once at start and kept only in memory.
- **What never reaches a log:** the secret, SMTP credentials, verification codes, e-mail addresses
  (logs carry a recipient index, not the address), heir secrets and proof inputs. `/health` shows the
  public key and the RPC URL only.
- **Crash and restart:** the action table in SQLite plus the chain state make a restart safe;
  evidence in [`docs/evidence/keeper-crash-restart.txt`](evidence/keeper-crash-restart.txt)
  (`keeper/test/crash-restart.test.ts`).

## Contract admin

Today (testnet) it is a single key. It can replace the code of any contract with
`ctg upgrade`, which includes code that releases funds. Before mainnet:

1. Multisig admin (e.g. 3 of 5) without the team as sole signer.
2. Upgrade with an announced timelock, so the owner can revoke and withdraw first.
3. Or disable upgrades after the audit.

**Roadmap (not built).** The contracts have no `set_admin` and no timelock: the admin is fixed in the
constructor, and `upgrade` takes effect at once. A real timelock means new functions (propose, then execute after
a delay, with an event the owner can watch), tests, and a redeploy of the four contracts. It is out of scope
before the Caatinga Bounties deadline. A multisig on the admin account needs no contract change.

**Evidence (scratch contract, not the real deployment).** `scripts/prove-multisig-admin.sh` deploys a throwaway
verifier on testnet whose admin is a new account with three signers (weight 1 each), master key weight 0 and
medium threshold 2. Result in [`docs/evidence/multisig-admin-20261209-012024.txt`](evidence/multisig-admin-20261209-012024.txt): the old master key and a
non-signer are refused (`TxBadAuth`), one signer is refused (`OpBadAuth`), and two signers upgrade the code.
What this does **not** show: the real contracts still have a single admin (`heranca-titular`), the contracts
cannot change admin (no `set_admin`), so moving the real deployment to a multisig admin means a redeploy of
the four contracts with the new admin address. The scratch run proves the mechanism, not the migration.

## What never goes into git

`.gitignore` covers: `.demo/` (heir secrets generated in the demo), `circuits/**/input.json`
(proof input with the secret), `keeper/data/` (database and logs), `.env*`, `target/`, `node_modules/`.
`heir-tree` writes files containing secrets with 0600 permissions.
