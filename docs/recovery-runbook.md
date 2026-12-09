# Recovery runbook

Short procedures for the failures that matter in this protocol. Each one says what was
actually run and what was only reasoned about. Commands use the testnet identities from
`docs/keys.md`; replace `$ADMIN` with the contract admin identity and `$NET` with
`--network testnet`.

| # | Situation | Procedure | Status |
| --- | --- | --- | --- |
| R1 | An upgrade is bad (wrong behavior after `ctg upgrade`) | [Roll the code back](#r1-roll-the-code-back-after-a-bad-upgrade) | Upgrade and roll-back to the old hash run on testnet in a scratch project ([evidence](evidence/stress-caatinga-20261209-000917.txt)); the roll-back used a same-behavior build, not a broken one |
| R2 | A contract's code or instance was archived | [Restore and renew](#r2-restore-an-archived-contract) | Renewal run on testnet. `restore` run only on an entry that was not archived (no-op); the real archived case is **not run** |
| R3 | The artifacts file points to the wrong IDs | [Roll the artifacts back](#r3-the-artifacts-file-is-wrong) | Run on testnet in a scratch project (same evidence file) |
| R4 | The keeper is down or its key leaked | [Replace the keeper](#r4-the-keeper-is-down-or-its-key-leaked) | Crash/restart run (`docs/evidence/keeper-crash-restart.txt`) |

Nothing here needs the owner's, guardians' or heirs' keys. Funds are never moved by a
recovery step: the Vault releases only through the Trigger's rules.

## Before any recovery

1. Stop acting on assumptions: run `npx ctg status $NET --strict` and note which contract is
   `stale`, `missing` or `unknown`.
2. Check the live code against the artifact: the WASM hash in `caatinga.artifacts.json` for the
   contract versus what the chain reports (`stellar contract info` / `ctg inspect`).
3. Pause the keeper if it is acting on the affected contract (stop the process; it resumes from
   its stored cursor and action journal, nothing is lost).

## R1. Roll the code back after a bad upgrade

`ctg rollback` only restores a previous contract **ID** in the artifacts file (a logical
rollback). It does not change on-chain code. To put previous code back, upgrade again to the
old WASM:

1. Check out the commit that produced the last good WASM (the artifacts file keeps its hash in
   `wasmHash`, and `ctg upgrade` prints the `from`/`to` hashes).
2. `npx ctg build <contract>` and compare the built hash to the recorded good one.
3. `npx ctg upgrade <contract> $NET --source $ADMIN --expected-hash <good-hash>`. The flag makes
   the command fail before upload when the local build is not the expected one.
4. Verify: `npx ctg status $NET --strict`, `npx ctg smoke $NET --source $ADMIN`, then
   `npm test` against the network the keeper uses.
5. Resume the keeper; it records a `wasm_upgraded` entry for the contract when it sees the new
   hash (`docs/evidence/demo-keeper-v2.txt` shows one).

Limits: an upgrade that changed stored data in a way the old code cannot read cannot be undone
by this procedure. Measured: after a type change, rolling back made a plan stored before the upgrade readable again,
but a plan written by the new version was unreadable by the old code (`docs/evidence/stress-cascade-20261209-005622.txt`). For that reason shared types change only with an upgrade of all four contracts
in the same window (`docs/composability-risks.md`, row "Incompatible data format").

## R2. Restore an archived contract

Symptoms: every call through the contract fails; `ctg status` or a read reports an archived or
missing entry.

1. Restore the instance: `stellar contract restore --id <contract-id> --source-account $ADMIN
   --network testnet`. For the code entry add `--wasm-hash <hash>`.
2. Renew so it is not archived again soon: `stellar contract extend` on the instance and the code
   (the keeper does this for the verifier with `VERIFIER_MIN_TTL_LEDGERS` /
   `VERIFIER_EXTEND_TO_LEDGERS`; for the other three it calls `bump`).
3. Verify with `ctg smoke`. Archived plan or nullifier entries in the Vault are restored the
   same way; they are never recreated empty, so a nullifier cannot be forgotten
   (`docs/zk-threat-model.md`, T17).

The cost of renewing a contract on testnet is in `docs/costs.md`.

## R3. The artifacts file is wrong

1. `git log -p caatinga.artifacts.json` to find the last good version, or use the history the
   file keeps per contract.
2. `npx ctg rollback <contract> $NET --to <contract-id>` for each wrong contract.
3. `npx ctg status $NET --strict` must pass before the keeper, scripts or the app are restarted.
   They all resolve IDs from this file and never hardcode them.

## R4. The keeper is down or its key leaked

The keeper only pays fees, and anyone can run another one (`docs/keys.md`). If it is down, start
another instance; the on-chain state and the action key in its database prevent duplicate
effects. If its key leaked, generate a new one, fund it, restart with the new
`KEEPER_IDENTITY`/`KEEPER_SECRET`, and empty the old account. The loss is bounded by the old
account's XLM balance.

## What this runbook does not cover

- Loss of the contract admin key. There is no recovery in the contracts: the admin is the only
  account that can upgrade. For mainnet, `docs/keys.md` lists the planned controls (multisig,
  timelock, or freezing upgrades after an audit).
- Network-wide events (protocol upgrades, testnet resets). After a reset the artifacts still list contracts
  that no longer exist, and a plain `ctg deploy` skips them (friction log item 21). `ctg deploy --upgrade`
  redeployed the whole graph on a reset local network and `ctg smoke` passed afterwards
  (`docs/evidence/stress-multinet-20261209-004402.txt`; not run on a real testnet reset).
