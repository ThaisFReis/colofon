# Pool mutation tests

Local run on 2026-12-10 from revision `d7b4b7b` with the new tests in this branch.
The unmodified pool passed all 29 contract tests. Each temporary mutation below caused
the listed test to fail an assertion. The first seven cases match the survivors identified
by the jury. The last five are independently selected controls.

## Re-run on 2026-12-12

Repeated from `main` at `5466895` with [`scripts/mutate-pool.py`](../scripts/mutate-pool.py): baseline 29 passed,
0 failed, then **12 of 12 mutations caught**. The selected test ran and failed each time, with no compilation
errors. Raw output: [`evidence/pool-mutation-20261212.txt`](evidence/pool-mutation-20261212.txt). The script restores
the contract and the test snapshots afterwards.

This is a hand-picked list of guards, not a full mutation-testing tool run. Other guards in the pool may not be covered.

## Reproduce locally

Fast path, in a disposable checkout after `npm run test:pool`: `python3 scripts/mutate-pool.py`.
The manual steps below do the same thing one case at a time.


Use a disposable checkout with this branch's tests. Install the locked Node dependencies and compile the witness generators as shown in [CI](../.github/workflows/ci.yml). Run
`npm run test:pool` to build the verifiers and establish the baseline. For each case, disable
only the listed guard inside the named function, then run its test:

```sh
cargo test --locked --manifest-path contracts/pool/Cargo.toml test::<test-name> -- --exact
```

Restore the original contract before starting the next case. Count a mutation as caught only
if the selected test runs and fails an assertion. Record compilation errors separately.

| Function | Guard disabled | Failing test | Result |
| --- | --- | --- | --- |
| `unfreeze_plan` | Compliance authorization | `privileged_operations_require_the_assigned_role` | Caught |
| `freeze_note` | Compliance authorization | `privileged_operations_require_the_assigned_role` | Caught |
| `set_compliance` | Compliance authorization | `privileged_operations_require_the_assigned_role` | Caught |
| `unpause` | Compliance authorization | `privileged_operations_require_the_assigned_role` | Caught |
| `upgrade` | Admin authorization | `privileged_operations_require_the_assigned_role` | Caught |
| `verify_exit` | Canonical nullifier check | `exit_and_clawback_reject_non_canonical_nullifiers` | Caught |
| `spend` | Denomination spend limit | `exhausted_denomination_rejects_an_otherwise_valid_note` | Caught |
| `freeze_plan` | Compliance authorization | `admin_is_not_compliance` | Caught |
| `pause` | Compliance authorization | `admin_is_not_compliance` | Caught |
| `check_nullifier` | Canonical withdrawal nullifier check | `non_canonical_nullifier_cannot_double_spend` | Caught |
| `withdraw` | Note-root history check | `old_root_in_history_is_accepted_and_unknown_root_is_not` | Caught |
| `withdraw` | Withdrawal proof verification | `invalid_proof_is_rejected` | Caught |
