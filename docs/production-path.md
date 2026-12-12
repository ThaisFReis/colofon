# Path to production

Colofon is a testnet prototype. This page lists what separates it from a mainnet pilot, using only
facts already recorded in the linked documents. It sets no dates and makes no cost estimate: nothing here
has been measured, and none of it is done.

## Where it stands

| Area | Today (testnet, December 2026) | Source |
| --- | --- | --- |
| Trusted setup | Development ceremony, single party. Whoever kept the toxic waste can forge proofs for any root. | [`zk-threat-model.md`](zk-threat-model.md) |
| Audit | None. | [`audit-scope.md`](audit-scope.md) |
| Contract upgrades | One admin key can `upgrade` every contract. | [`keys.md`](keys.md), [`audit-scope.md`](audit-scope.md) |
| Court-order role | Three local demo key aliases; two signatures authorize. Independent human custody is not established. | [`compliance.md`](compliance.md#who-holds-the-keys) |
| Privacy of amounts | Vault balance and payouts are public. The shielded pool is experimental and its demo anonymity set is 1. | [`zk-threat-model.md`](zk-threat-model.md#who-sees-what-pool) |
| Legal review | Research only, not a legal opinion. | [`compliance.md`](compliance.md#only-a-lawyer-can-settle) |
| User research | Not done. No interview with an owner, an heir or a succession lawyer is recorded in this repository. | — |

## Gates before any mainnet use

Each item blocks the next stage until it is done. Order is by dependency, not by effort.

1. **Multi-party ceremony.** Replace the development ceremony with an MPC ceremony and import it with
   `ctg zk import-ceremony`. Caatinga refuses a mainnet deploy with a development ceremony.
2. **Independent review of the circuits.** `heir_membership` first. `note_withdraw` and `note_exit` only if the pool
   stays in scope. Include the Poseidon parameters and the nullifier canonicality checks.
3. **Upgrade control.** Put `upgrade` behind a multisig with a timelock, or disable it after the audit.
   The verifier is the most sensitive contract: an admin can replace it with one that accepts any proof.
4. **Audit of the contracts.** Scope is in [`audit-scope.md`](audit-scope.md). The pool tests and mutation run
   ([`pool-mutation-tests.md`](pool-mutation-tests.md)) are inputs to an audit, not a substitute.
5. **One vault per plan or per owner.** Today one Vault holds every plan's funds, so a single issuer freeze
   blocks every heir (threat T21, T22). This changes a deployed interface and needs a new version.
6. **Estate designation.** Require the estate administrator's signature and long contest windows (threat T28).
7. **Legal and user research.** Answer the open questions in [`compliance.md`](compliance.md#only-a-lawyer-can-settle)
   with a lawyer in Brazil and in the US, and interview real owners, heirs and a succession lawyer before a pilot.
8. **Keeper operations.** Run at least two keepers with balance alerts ([`keys.md`](keys.md)). Rent renewal of the
   contracts costs about 122 XLM per six months on testnet ([`costs.md`](costs.md)); mainnet cost is not measured.

## Parameters that already exist

- The claim window is a per-plan setting, `claim_window_secs`, validated as non-zero in the registry. The demo
  plans use 24 hours because a short window makes the sweep testable in one session. A production plan
  would pick a window with legal advice.
- Guardian threshold, inactivity, grace and challenge periods are also per-plan settings.

## What stays out of scope until the gates pass

- Browser flow for mode 2 (pool) and for creating a mode 1 plan with a private heir list. See the
  [roadmap](../README.md#roadmap).
- Several notes per proof, events with an indexer instead of stored leaves.
- Freeze and clawback in the v1 Vault.
- Any claim that the protocol is secure, audited or non-custodial.
