#!/usr/bin/env bash
# Scale test: how does Caatinga handle a bigger contract graph than our four?
#
# Builds throwaway projects with 4, 9 and 15 contracts (verifier, registry, N copies of
# the vault, one trigger) and, for each size, measures and checks:
#   - `ctg deploy --no-wire`: wall time and that every contract was deployed after the
#     ones it depends on (from `deployedAt` in the artifacts)
#   - `ctg wire`: wall time for N+1 post-deploy hooks and their read checks
#   - `ctg smoke`, `ctg status`
#   - `ctg deploy --if-changed`: nothing should be redeployed
#   - `ctg deploy --upgrade`: full graph redeploy, with new IDs and history entries
#
# It uses fresh testnet contracts in a scratch project (about 0.01 XLM per contract per
# deploy); the real artifacts file and our deployed contracts are untouched.
#
# Usage:  scripts/stress-scale.sh
#         VAULT_COUNTS="1 6 12" scripts/stress-scale.sh   (default; sizes 4, 9, 15)
#         SETUP_ONLY=1 scripts/stress-scale.sh            (generate one project, no network)
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
export NO_COLOR=1
OWNER=${OWNER:-heranca-titular}
NETWORK=testnet
WASM_REL=target/wasm32v1-none/release
VAULT_COUNTS=${VAULT_COUNTS:-"1 6 12"}
STAMP=$(date +%Y%m%d-%H%M%S)
EVIDENCE=${EVIDENCE:-$ROOT/docs/evidence/stress-scale-$STAMP.txt}
mkdir -p "$(dirname "$EVIDENCE")"
exec > >(tee "$EVIDENCE") 2>&1
. scripts/stress/lib.sh
check_tools

# Writes caatinga.config.ts and an empty artifacts file for N vault copies.
generate_project() { # $1 = work dir, $2 = number of vaults
  python3 - "$1" "$2" <<'PY'
import json, sys
work, n = sys.argv[1], int(sys.argv[2])
rel = "target/wasm32v1-none/release"
def contract(name, src, deps, args):
    d = ", ".join(f'"{x}"' for x in deps)
    a = ",\n".join(f'        {k}: "{v}"' for k, v in args.items())
    dep = f"\n      dependsOn: [{d}]," if deps else ""
    return f'''    {name}: {{
      path: "./contracts/{src}",
      wasm: "./contracts/{src}/{rel}/{src}.wasm",{dep}
      deployArgs: {{
{a}
      }}
    }}'''
admin = "${source.address}"
reg = "${contracts.registry.contractId}"
ver = "${contracts.verifier.contractId}"
blocks = [contract("verifier", "verifier", [], {"admin": admin}),
          contract("registry", "registry", [], {"admin": admin})]
graph = {"verifier": [], "registry": []}
for i in range(1, n + 1):
    blocks.append(contract(f"vault_{i}", "vault", ["registry", "verifier"],
                           {"admin": admin, "registry": reg, "verifier": ver}))
    graph[f"vault_{i}"] = ["registry", "verifier"]
blocks.append(contract("trigger", "trigger", ["registry", "vault_1"],
                       {"admin": admin, "registry": reg, "vault": "${contracts.vault_1.contractId}"}))
graph["trigger"] = ["registry", "vault_1"]
trig = "\\\\${contracts.trigger.contractId}"   # leading backslash: see docs/friction-log.md item 8
hooks = [f'    {{ contract: "registry", method: "set_trigger", args: {{ trigger: "{trig}" }} }}']
reads = [f'    {{ contract: "registry", method: "trigger", expect: {{ matcher: "contains", value: "${{contracts.trigger.contractId}}" }} }}']
for i in range(1, n + 1):
    hooks.append(f'    {{ contract: "vault_{i}", method: "set_trigger", args: {{ trigger: "{trig}" }} }}')
    reads.append(f'    {{ contract: "vault_{i}", method: "links", expect: {{ matcher: "contains", value: "${{contracts.trigger.contractId}}" }} }}')
cfg = f'''import {{ defineConfig }} from "@caatinga/core";

export default defineConfig({{
  project: "heranca",
  defaultNetwork: "testnet",
  contracts: {{
{",\n".join(blocks)}
  }},
  postDeploy: [
{",\n".join(hooks)}
  ],
  postDeployRead: [
{",\n".join(reads)}
  ],
  smoke: {{
    reads: [
      {{ contract: "registry", method: "trigger", expect: '"${{contracts.trigger.contractId}}"' }},
      {{ contract: "trigger", method: "vault", expect: '"${{contracts.vault_1.contractId}}"' }}
    ]
  }},
  networks: {{
    testnet: {{
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015"
    }}
  }}
}});
'''
open(f"{work}/caatinga.config.ts", "w").write(cfg)
art = {"project": "heranca", "networks": {"testnet": {"contracts": {}, "dependencyGraph": graph}}, "version": 2}
open(f"{work}/caatinga.artifacts.json", "w").write(json.dumps(art, indent=2))
PY
}

# Every contract's deployedAt must be later than or equal to its dependencies'.
order_ok() {
  jq -e '.networks.testnet as $n | [ $n.dependencyGraph | to_entries[] | .key as $c | .value[] as $d
         | ($n.contracts[$c].deployedAt // "") >= ($n.contracts[$d].deployedAt // "9") ] | all' \
     "$WORK/caatinga.artifacts.json" >/dev/null
}

step "Environment"
note "Caatinga $(npx ctg --version 2>/dev/null | tail -1), Stellar CLI $(stellar --version | head -1 | cut -c1-14), identity $OWNER, network $NETWORK"

TABLE=()
for V in $VAULT_COUNTS; do
  TOTAL=$((V + 3))
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/caatinga-scale.XXXXXX")
  step "Graph of $TOTAL contracts (verifier, registry, $V vaults, trigger) in $WORK"
  prepare_work
  generate_project "$WORK" "$V"
  [ "${SETUP_ONLY:-0}" = 1 ] && { note "SETUP_ONLY=1: project generated, stopping."; echo "$WORK"; break; }
  FLAGS="--network $NETWORK --source $OWNER --no-generate --no-sync-env"

  t=$(now); out=$(ctg deploy $FLAGS --no-wire); dt=$(elapsed $t)
  echo "$out" | tail -4 | sed 's/^/     | /'
  n=$(count_deployed)
  [ "$n" = "$TOTAL" ] && record "$TOTAL-deploy" PASS "$n/$TOTAL contracts in ${dt}s" || record "$TOTAL-deploy" FAIL "$n/$TOTAL contracts after ${dt}s"
  order_ok && record "$TOTAL-order" PASS "every contract was deployed after its dependencies" || record "$TOTAL-order" FAIL "dependency order violated"

  t=$(now); out=$(ctg wire --network $NETWORK --source $OWNER); wt=$(elapsed $t)
  echo "$out" | tail -4 | sed 's/^/     | /'
  echo "$out" | grep -qi "error\|fail" && record "$TOTAL-wire" FAIL "wire reported an error (${wt}s)" || record "$TOTAL-wire" PASS "$((V + 1)) hooks and $((V + 1)) read checks in ${wt}s"

  ctg smoke --network $NETWORK --source $OWNER | tail -3 | sed 's/^/     | /'
  ctg status --network $NETWORK | tail -6 | sed 's/^/     | /'

  before=$(art ".networks.$NETWORK.contracts | map_values(.contractId) | tojson")
  t=$(now); ctg deploy $FLAGS --if-changed | tail -3 | sed 's/^/     | /'; it=$(elapsed $t)
  after=$(art ".networks.$NETWORK.contracts | map_values(.contractId) | tojson")
  [ "$before" = "$after" ] && record "$TOTAL-ifchanged" PASS "nothing redeployed (${it}s)" || record "$TOTAL-ifchanged" FAIL "IDs changed with --if-changed"

  t=$(now); ctg deploy $FLAGS --upgrade | tail -4 | sed 's/^/     | /'; ut=$(elapsed $t)
  changed=$(jq -n --argjson a "$before" --argjson b "$(art ".networks.$NETWORK.contracts | map_values(.contractId)")" '[$a|keys[] as $k | select($a[$k] != $b[$k])] | length')
  hist=$(art ".networks.$NETWORK.contracts | map(.history | length) | add")
  [ "$changed" = "$TOTAL" ] && record "$TOTAL-redeploy" PASS "all $TOTAL IDs changed in ${ut}s; $hist history entries" || record "$TOTAL-redeploy" FAIL "$changed of $TOTAL IDs changed"
  ctg smoke --network $NETWORK --source $OWNER | tail -2 | sed 's/^/     | /'
  TABLE+=("$TOTAL|$dt|$wt|$it|$ut")
done

step "Timings (seconds)"
printf "%-10s | %-12s | %-10s | %-12s | %-14s\n" Contracts "deploy" "wire" "--if-changed" "--upgrade (all)"
for r in "${TABLE[@]}"; do IFS='|' read -r a b c d e <<<"$r"; printf "%-10s | %-12s | %-10s | %-12s | %-14s\n" "$a" "$b" "$c" "$d" "$e"; done
summary
