# Composability risks

Four contracts that call each other, plus the asset's SAC. This document lists what can
go wrong **in the composition**: dependencies that change, reentrant calls, authorization between
contracts, wiring, and errors that cross the boundary. Risks of the ZK flow are in
[`zk-threat-model.md`](zk-threat-model.md); the architecture is in [`architecture.md`](architecture.md).

## 1. Upgrading a dependency

| Risk | Example | Mitigation |
| --- | --- | --- |
| **Incompatible data format** | The Registry gains a field in `PlanConfig` and is updated with `ctg upgrade`; the Trigger and the Vault, still on the old format, fail to decode the `Plan` (Soroban structs are maps with fixed keys). | All contracts use the types from the `heranca-types` crate: a change breaks the build of all of them at the same time. Operational rule: if `heranca-types` changes, run `ctg upgrade` on all four in the same window and run `ctg regression`/`npm test`. **Measured on testnet (`scripts/stress-cascade.sh`, [evidence](evidence/stress-cascade-20261209-005622.txt)):** (1) while versions are mixed, the Trigger's and the Vault's reads of the plan fail with `Error(Object, UnexpectedSize)`; the window lasted about 10 s (9.5–9.7 s) for three `ctg upgrade` calls in either order, so upgrading in a different order does not avoid it. (2) A new `Option<u32>` field in `PlanConfig` is **not** enough: a plan stored before the upgrade could not be read by the Registry, the Trigger or the Vault even after all three were upgraded. Plans need a new versioned struct or key plus a migration before any consumer switches. (3) Rolling back to v1 made the old plan readable again, but a plan written by v2 became unreadable. Not tested: a decode-tolerant consumer, pausing the plans during the window, or a migration. |
| **Malicious or buggy upgrade** | A compromised admin replaces the Trigger's WASM with one that calls `vault.release` on any plan, or the verifier's with one that accepts any proof. | Testnet: single admin (the deploy identity). Mainnet: multisig admin with a timelock, notice to owners and an exit right (`revoke` + `withdraw`) before the upgrade takes effect; or contracts frozen after the audit. |
| **New ID breaks the wiring** | `ctg deploy --upgrade` gives the Trigger a new ID, but the Registry and the Vault still point to the old one (`set_trigger` does not swap). | To change code, use `ctg upgrade` (same ID, wiring preserved). A new ID for a dependency requires redeploying whatever depends on it: that is what we did when introducing the Trigger (`ctg deploy --upgrade` on the whole graph, with history in `caatinga.artifacts.json`). |
| **Trigger upgrade redirects estate payments** | The Vault pays whatever account `trigger.estate_of` returns. A replaced Trigger could name any account, without touching the Vault. | Same admin controls as above. The Trigger is as sensitive as the Vault: an audit and a timelock must cover both. |
| **`estate_of` changes its signature** | The Trigger is upgraded and returns another type; the Vault fails to decode it and `claim_estate`/`sweep` revert. | Safe failure (nothing moves). Types come from the shared crates; upgrade both in the same window. |
| **Circuit key changes** | Changing the circuit produces a new verification key; old proofs stop being valid and the verifier must be updated. | `ctg zk build --embed-vk` → `ctg build verifier` → `ctg upgrade verifier` (same ID). `ctg status` flags when the key has changed since the last proof. |

## 2. Reentrancy

Soroban forbids a contract from being called again while it is already on the stack: the host aborts the
transaction. The protocol's call graph also has no cycles at runtime:

| Entry point | Maximum stack |
| --- | --- |
| `registry.create_plan` | Registry → Trigger (`register` does not call the Registry) |
| `registry.update_plan` | Registry → Trigger (`state`, read-only) |
| `trigger.execute` | Trigger → Registry (returns) → Trigger → Vault → Registry (returns) |
| `vault.claim_zk` | Vault → Registry (returns) → Vault → Verifier (returns) → Vault → SAC |
| `vault.claim_estate` / `vault.sweep` | Vault → Registry (returns) → Vault → Trigger (`estate_of`, which reads the Registry; returns) → Vault → SAC |

Even so, the functions follow "effects before interactions": the Trigger writes `Executed` before
calling `vault.release`; the Vault writes `paid`, `balance` (and the nullifier or `swept`) before `transfer`.

## 3. Authorization between contracts

| Edge | Guarantee | Test |
| --- | --- | --- |
| Registry → `trigger.register` | `registry.require_auth()` is only satisfied when the Registry is the direct caller | `only_the_registry_can_register_a_plan` |
| Trigger → `vault.release` | `trigger.require_auth()` likewise; no one else releases the Vault | `only_the_trigger_can_release_the_vault`, `only_trigger_can_release` |
| `execute` without a signature | The Trigger authorizes the Vault by being the invoker; no account needs to sign | `execute_release_works_without_any_signature` |
| `confirm_death` | Requires the guardian's own signature | `confirm_death_requires_the_guardian_signature` |

The negative tests require a **host authorization** failure (`Err(Err(_))`), not a contract rule
error, so they do not pass by accident.

### The Vault depends on the Trigger to pay estates

Before v2 the Vault only took one order from the Trigger (`release`). Now it also **asks** it who the
estate account is, in `claim_estate` and `sweep`:

| What the Trigger answers | What the Vault does | Test |
| --- | --- | --- |
| `None` (not executed, no proposal, or contest window still open) | `EstateNotReady` (#116); the balance stays | `estate_not_ready_before_window_or_without_threshold` |
| An account | Pays `frozen − paid` to it; the caller cannot choose another | `designated_estate_pays_after_threshold_and_challenge_window` |
| The call itself fails (instance archived, not linked) | The transaction reverts | — |

The designation rules (who may propose, quorum, contest window) live only in the Trigger. The Vault
does not re-check them, so a bug there is a bug in who gets paid. Failure modes of the designation
itself, none of which the contracts resolve:

- **Wrong or lost final account.** After `ready_at` it cannot be changed. A claim pays it; if nobody
  holds its key, the funds are gone, and if it cannot receive the asset (no trustline) they stay in the
  Vault until it can.
- **One guardian can stall.** Any single guardian may contest, or propose again and reset the
  approvals, as long as no proposal is final.

## 4. Wiring

- **Window between deploy and wire:** before `ctg wire`, the Registry has no Trigger
  (`create_plan` → `NotLinked`) and the Vault has no Trigger (`release` → `NotLinked`). The failure is
  safe: nothing is created or released. The graph's `ctg deploy` already runs the wire right after.
- **Rewiring to another address:** `set_trigger` is idempotent with the same address and refuses
  to swap (`AlreadyLinked`). This stops an admin from diverting the Vault to another "trigger" after
  deploy, at the cost of requiring a redeploy to swap.
- **Check:** three `postDeployRead` entries check the wiring after each wire, and `ctg smoke`
  checks again with three reads of its own (`smoke.reads` in `caatinga.config.ts`).

## 5. Errors that cross contracts

A contract error reaches the caller only as `Error(Contract, #n)`, without saying which contract
it came from. In the tests, SAC error 11 (deauthorized balance) was read as the Vault's
`SharesExceeded = 11`. That is why each contract uses its own range:

| Range | Contract |
| --- | --- |
| 1–13 | SAC (asset) |
| 101–119 | Vault |
| 201–210 | Registry |
| 301–312 | Trigger |

## 6. The asset as a dependency

- **Arbitrary asset:** any owner can create a plan with any token contract. The
  Vault's accounting is per plan and each plan only moves its own asset: a fake token only
  affects the plan that uses it.
- **Issuer:** Circle's USDC can freeze the Vault's balance (`auth_revocable`), but cannot
  withdraw it (`auth_clawback_enabled = false`, checked on 01/12/2026). A freeze blocks
  every plan in that asset because the Vault is a single address; for mainnet, one Vault per plan
  or per owner isolates this (`zk-threat-model.md`, T21–T23).
- **Failed payment:** a destination without a trustline or deauthorized makes the transfer fail, and the
  whole transaction reverts (the nullifier and `paid` are not written).

## 7. Dependency lifetime (TTL)

If a contract's instance or code is archived, every call that goes through it fails until
someone restores the entry. Since the Trigger and the Vault read the Registry on every operation, the Registry
is the most sensitive point. The keeper calls `bump` on the three contracts before the TTL expires (see
[`costs.md`](costs.md): rent for the code and the instance is charged only in `bump`, not to users).

## 8. IDs taken from the artifacts

Scripts, keeper and frontend resolve the IDs from `caatinga.artifacts.json` (or from the bindings generated
by `ctg generate`), never from hardcoded values. A stale artifact would point to old
contracts: `ctg status --strict` fails in that case, and the file's history allows `ctg rollback`.
