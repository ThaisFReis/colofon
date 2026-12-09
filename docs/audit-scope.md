# Audit scope

Entry point for a reviewer. It says what is in scope, what is not, who is trusted with what, which
properties must hold (each with the test that checks it), and which limits are known and accepted.
The structure follows the audit package of [Nido](https://github.com/nidohq/nido) (`docs/AUDIT_SCOPE.md`),
which we adopted because it makes a review start from claims instead of from the code.

Status: testnet, December 2026. No external audit. Nothing here is a promise that the contracts are
safe; it is a list of what we claim and how to check each claim.

## In scope

| Component | Path | Why it matters |
| --- | --- | --- |
| Registry | `contracts/registry` | Holds the plan and the immutable asset; the heirs root lives here |
| Trigger | `contracts/trigger` | The state machine (Active, Grace, Executed, Revoked) and the estate designation |
| Vault | `contracts/vault` | Holds the money; pays heirs and the estate account |
| Verifier | `contracts/verifier` | Groth16 verification over BLS12-381 |
| Shared types | `contracts/types` | One definition of `PlanConfig`, so a change breaks every contract at once |
| Circuit | `circuits/heir_membership` | What an heir proves; 2,460 constraints (`circom --O2`) |
| Heir tree tool | `tools/heir-tree` | Computes the Merkle root with the same Poseidon crate the host uses |

## Out of scope

| Component | Why |
| --- | --- |
| The keeper (`keeper/`) | Off-chain. It only calls what anyone may call, so a faulty keeper can delay but not redirect money. Its own threat model is in [`keys.md`](keys.md) |
| The web app and the sites | Clients. They build transactions the contracts then check |
| Nido's contracts and Perch | Third party. We call them as a user would; see [`nido-integration.md`](nido-integration.md) for what we rely on |
| The asset contract (SAC) | Issued by a third party; see "The asset as a dependency" in [`composability-risks.md`](composability-risks.md) |
| The development ceremony | Groth16 needs a trusted setup; ours is a development ceremony, stated in [`zk-threat-model.md`](zk-threat-model.md) |

## Who is trusted with what

| Actor | Can | Cannot |
| --- | --- | --- |
| Owner (a G account or a Nido smart account) | Create, update and revoke a plan; deposit; withdraw while not released; check in | Change the asset of a plan; act after release |
| Guardians | Confirm the death (threshold of N); designate and contest the estate account | Move money; act alone below the threshold |
| Heir | Claim a share with a proof | Claim twice (nullifier), claim another heir's share (the proof binds the recipient) |
| Anyone | Call `start_grace`, `execute`, `claim_estate`, `sweep`, `bump` | Do any of them out of order or early |
| Contract admin | Upgrade a contract's code (`ctg upgrade`, same ID) | Nothing without that being visible in `caatinga.artifacts.json` history. On mainnet this must be a multisig with a timelock |
| Keeper | Submit the calls anyone may submit; sponsor an heir's claim fee | Authorize anything for an owner, guardian or heir |
| Session or agent key on a Nido account | Only what its rule says (for example deposit up to a cap) | Check in: a check-in is proof of life, so the rule set never grants it to a key other than the owner's passkey |

The admin is the largest trust assumption and is documented as such in
[`composability-risks.md`](composability-risks.md#1-upgrading-a-dependency).

## Properties that must hold

Each row is checkable. A claim without a test is marked.

| # | Property | Checked by |
| --- | --- | --- |
| P1 | Only the Registry can register a plan in the Trigger | `only_the_registry_can_register_a_plan` |
| P2 | Only the Trigger can release the Vault | `only_the_trigger_can_release_the_vault`, `only_trigger_can_release` |
| P3 | Executing a plan needs no signature, so nobody can block it by refusing to sign | `execute_release_works_without_any_signature` |
| P4 | A guardian's confirmation needs that guardian's own authorization | `confirm_death_requires_the_guardian_signature` |
| P5 | The estate account is paid only after the threshold and the contest window | `designated_estate_pays_after_threshold_and_challenge_window`, `estate_not_ready_before_window_or_without_threshold` |
| P6 | A proof is spent once: the nullifier is written before the payment | `replayed_proof_is_rejected` (and `#109` on testnet), threat T3 |
| P7 | The heir's destination is fixed in the leaf, so a stolen proof pays the heir, not the thief | [`zk-threat-model.md`](zk-threat-model.md), threat T2 (front-running) |
| P8 | The plan's asset cannot change after creation | `update_plan_needs_the_owner_and_cannot_change_the_asset` |
| P9 | Plan creation and update refuse invalid guardians, threshold, periods and root | `invalid_guardians_threshold_periods_and_root_are_rejected` |
| P10 | An owner that is a Nido smart account can create a plan, check in and be paid out like a G account | `tools/nido/e2e.mjs` on testnet (not a unit test; see the transaction hashes in [`nido-integration.md`](nido-integration.md)) |
| P11 | A session key cannot exceed its cap and cannot check in | `tools/nido/e2e.mjs`, the two "refused" steps |
| P12 | Money never leaves the Vault except to an heir recipient, the designated estate account, a Trust address or the owner (withdraw before release) | Reviewed by reading `pay_estate`, `claim_zk`, `withdraw`; no single test covers it. **This is the property we most want a reviewer to attack.** |

## Known limits and accepted risks

| Limit | Consequence | Where it is written |
| --- | --- | --- |
| Development ceremony, no audit | The verification key is not production grade | [`zk-threat-model.md`](zk-threat-model.md) |
| Single admin on testnet | A compromised admin key could replace code | [`keys.md`](keys.md) |
| An inactive owner who is alive is treated as dead after the grace period unless they check in | By design; the grace period and the guardians are the mitigation | [`architecture.md`](architecture.md) |
| One guardian can stall the estate designation | `trigger.contest_estate` accepts any single guardian and drops the proposal, and a new one can be opened without limit while none is final. In a `Designated` plan, and in the sweep of an heir plan, the money stays in the vault for as long as one guardian keeps contesting. Accepted for now: the guardians are the people the owner chose and the alternative (a majority to contest) gives colluding guardians an easier path to name their own account (T28). Options if it matters: a limit on contests, a deadline after which the last proposal stands. It is the first thing to attack in P5 and P12 | [`composability-risks.md`](composability-risks.md), [`zk-threat-model.md`](zk-threat-model.md) T28 |
| The verifier is not renewed by any contract call | It has no `bump`; after about 180 days without renewal its code or instance is archived and every `claim_zk` fails until someone restores it. The keeper now checks its TTL once a day and extends it when low (tested with a fake chain; the extend operation was run on testnet) | [`costs.md`](costs.md), `keeper/README.md` |
| A smart-account owner needs one rule per authorization context | A deposit from a Nido account is two contexts (`vault.deposit` and `token.transfer`); without a rule for the token the call is refused | [`nido-integration.md`](nido-integration.md) |
| Rule ids on a Nido account are not contiguous after a re-apply | Code that hard-codes ids breaks; read them from the account | [`nido-integration.md`](nido-integration.md) |
| A sponsored claim spends the keeper's XLM | Bounded by a daily budget, per-IP and per-plan limits, and a simulation before every send. Run on testnet in plan 21 | `keeper/README.md`, [`nido-integration.md`](nido-integration.md) |
| The proof reveals nothing about other heirs, but the claim transaction is public | Who claimed, and when, is visible | [`zk-threat-model.md`](zk-threat-model.md) |
| Legal validity of an on-chain plan | Not claimed; only a lawyer can settle | [`compliance.md`](compliance.md) |

## Reading order

1. [`architecture.md`](architecture.md): contracts and calls, the lifecycle, authorization.
2. [`composability-risks.md`](composability-risks.md): upgrades, reentrancy, authorization between contracts.
3. [`zk-threat-model.md`](zk-threat-model.md): the heir proof.
4. [`keys.md`](keys.md): who holds which key.
5. [`costs.md`](costs.md): what each operation costs, measured.
6. [`nido-integration.md`](nido-integration.md): smart-account owners and session keys.
7. [`compliance.md`](compliance.md): what is and is not claimed legally.

## How to reproduce

```bash
npm test                         # contracts, circuit, tools, keeper
(cd tools/nido && npm ci && node e2e.mjs)   # smart-account owner, on testnet (about 3 minutes)
npx ctg status --network testnet --strict   # the deployed contracts match this tree
scripts/test-circuit.sh          # the witness only exists for valid inputs (8 cases)
PLAN_ID=<next id> scripts/e2e-zk.sh   # the whole ZK flow on testnet
```

Saved runs: [`evidence/test-circuit.txt`](evidence/test-circuit.txt) and [`evidence/e2e-zk-plan23.txt`](evidence/e2e-zk-plan23.txt)
(plan 23: the three rejections #305, #110, #109 and #13 in the right place, both heirs paid, `paid` equal to `frozen`).
