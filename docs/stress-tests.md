# Caatinga stress tests

What we pushed Caatinga 3.14.0 to do on the Colofon graph, with the script, the evidence file and the result.
All scripts run in a throwaway project with fresh contracts, so `caatinga.artifacts.json` and our deployed
contracts are never touched. Costs are testnet fees only. Dates are 2026-12-09.

| Test | Script | Evidence | Result |
| --- | --- | --- | --- |
| Failure in the middle of `ctg deploy`, recovery paths | `scripts/stress-caatinga.sh` | `evidence/stress-caatinga-20261209-000917.txt` | All checks passed |
| Graphs of 4, 9 and 15 contracts | `scripts/stress-scale.sh` | `evidence/stress-scale-20261209-003115.txt` | All checks passed |
| Testnet and a local network from one artifacts file | `scripts/stress-multinet.sh` | `evidence/stress-multinet-20261209-004402.txt` | All checks passed; one behavior observed after a chain reset |
| Cascade upgrade of the four contracts | not written | — | **Not done** |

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

## Limits

- Single runs, one machine, public testnet RPC: timings vary with network load.
- The scale graph uses copies of the vault, so every vault has the same code; it tests Caatinga's orchestration, not
  contract diversity.
- The cascade upgrade (changing `heranca-types` and upgrading all four contracts, measuring the window in which they
  disagree) is described in `composability-risks.md` and has not been measured.
