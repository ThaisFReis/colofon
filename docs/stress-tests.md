# Caatinga stress tests

What we pushed Caatinga 3.14.0 to do on the Colofon graph, with the script, the evidence file and the result.
All scripts run in a throwaway project with fresh contracts, so `caatinga.artifacts.json` and our deployed
contracts are never touched. Costs are testnet fees only. Dates are 2026-12-09.

| Test | Script | Evidence | Result |
| --- | --- | --- | --- |
| Failure in the middle of `ctg deploy`, recovery paths | `scripts/stress-caatinga.sh` | `evidence/stress-caatinga-20261209-000917.txt` | All checks passed |
| Graphs of 4, 9 and 15 contracts | `scripts/stress-scale.sh` | `evidence/stress-scale-20261209-003115.txt` | All checks passed |
| Testnet and a local network from one artifacts file | `scripts/stress-multinet.sh` | `evidence/stress-multinet-20261209-004402.txt` | All checks passed; one behavior observed after a chain reset |
| Cascade upgrade with a changed shared type | `scripts/stress-cascade.sh` | `evidence/stress-cascade-20261209-005622.txt` | Window of about 10 s measured; stored-data change breaks existing plans (see below) |

## Scale

Seconds, wall clock, one run each, testnet.

| Contracts | `deploy` | `wire` | `deploy --if-changed` | `deploy --upgrade` (all) |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 19.5 | 11.1 | 12.6 | 30.1 |
| 9 | 53.1 | 47.6 | 53.6 | 91.9 |
| 15 | 87.3 | 87.3 | 74.5 | 180.2 |

Every contract was deployed after the ones it depends on (checked from `deployedAt` in the artifacts), and every
redeploy gave new IDs with history entries. `ctg wire` takes about 5 to 7 seconds per hook. `--if-changed` redeploys
nothing but takes a similar time to `wire`; the log suggests it still runs the read checks, which we have not confirmed.

## Multiple networks

The same four contracts deployed to testnet and to a local Docker network (`stellar/quickstart`) from one artifacts
file: no ID is shared, deploying or upgrading on one network leaves the other's IDs and hashes unchanged, and `ctg status`
and `ctg smoke` work per network. After the local chain was reset, `ctg smoke` failed as it should, but a plain
`ctg deploy` skipped the missing contracts and then reported a wiring failure (friction log item 21);
`ctg deploy --upgrade` recovered.

## Cascade upgrade

Patched copies of the contracts (the repository is not edited), a real plan on a throwaway graph, and
simulated reads of the plan through the Registry, the Trigger and the Vault about twice a second while
`ctg upgrade` moved the graph to v2.

| Variant | Result |
| --- | --- |
| A. The Registry returns `Plan` with an extra field, storage unchanged | While versions were mixed, the Trigger and Vault could not decode the plan (`UnexpectedSize`) for about 10 s (9.5 s with the Vault first, 9.7 s with the Registry first). Everything was healthy once all three were on v2, and after rolling back to v1 |
| B. `PlanConfig` gains an `Option<u32>` field | A plan stored before the upgrade was unreadable by all three contracts, even with all upgraded. A new plan created under v2 worked. Rolling back to v1 restored the old plan, but a plan written by v2 became unreadable |

A first run, discarded because of two script bugs (a locale formatting error and a wrong `jq` expression),
measured 19.6 s and 9.1 s for variant A: the window is roughly the time of the `ctg upgrade` calls and varies
with RPC latency. Single runs; no migration, decode-tolerant consumer or pause was tried.

## Limits

- Single runs, one machine, public testnet RPC: timings vary with network load.
- The scale graph uses copies of the vault, so every vault has the same code; it tests Caatinga's orchestration, not
  contract diversity.
- The cascade test simulates reads; it does not send user transactions during the window.
