# Shared helpers for the scripts/stress-*.sh stress tests. Source it, do not run it.
# Every stress script works in a throwaway project directory ($WORK) so the real
# caatinga.artifacts.json and the contracts we have deployed are never touched.

export LC_NUMERIC=C
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$" || true; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
note() { printf "   %s\n" "$*"; }
now() { date +%s.%N; }
elapsed() { LC_ALL=C awk -v a="$1" -v b="$(now)" 'BEGIN{printf "%.1f", b-a}'; }
RESULTS=()
record() { RESULTS+=("$1|$2|$3"); printf "   -> %s: %s (%s)\n" "$1" "$2" "$3"; }
summary() {
  step "Summary"
  printf "%-12s | %-9s | %s\n" "Check" "Result" "Detail"
  for r in "${RESULTS[@]}"; do IFS='|' read -r a b c <<<"$r"; printf "%-12s | %-9s | %s\n" "$a" "$b" "$c"; done
  echo; echo "Evidence: $EVIDENCE"
}

# ctg inside the scratch project; stdout and stderr merged and filtered.
ctg() { (cd "$WORK" && npx ctg "$@") 2>&1 | quiet; }
art() { jq -r "$1" "$WORK/caatinga.artifacts.json" 2>/dev/null; }
contract_id() { art ".networks.${NETWORK:-testnet}.contracts.$1.contractId"; }
wasm_hash() { art ".networks.${NETWORK:-testnet}.contracts.$1.wasmHash"; }
count_deployed() { art ".networks.${NETWORK:-testnet}.contracts | length" || echo 0; }

# Copies the built WASM, the circuit folder and node_modules into $WORK.
prepare_work() {
  local c
  for c in verifier registry vault trigger; do
    [ -f "contracts/$c/$WASM_REL/$c.wasm" ] || { echo "no WASM for $c; run npm run build"; exit 1; }
    mkdir -p "$WORK/contracts/$c/$WASM_REL"
    cp "contracts/$c/$WASM_REL/$c.wasm" "$WORK/contracts/$c/$WASM_REL/"
  done
  cp package.json "$WORK/"
  cp -r circuits "$WORK/circuits"
  ln -s "$ROOT/node_modules" "$WORK/node_modules"
}

# Stops on a missing tool or identity.
check_tools() {
  local t
  for t in jq python3 stellar node awk; do command -v $t >/dev/null || { echo "missing: $t"; exit 1; }; done
  stellar keys address "$OWNER" >/dev/null 2>&1 || { echo "identity $OWNER not found"; exit 1; }
}
