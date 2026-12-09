#!/usr/bin/env bash
# Stress test of Caatinga's lifecycle tooling on the real four-contract graph.
#
# It never touches this repository's caatinga.artifacts.json or the contracts we
# have deployed: everything runs in a throwaway project directory with its own
# artifacts file and fresh testnet contracts (about 0.03 XLM per full deploy).
#
#   A. Failure in the middle of `ctg deploy`
#      A1  the RPC goes down after some contracts are deployed
#      A2  the `ctg` process is killed (SIGKILL) after some contracts are deployed
#      For each: what the artifacts file looks like, whether a lock is left behind,
#      and whether re-running the same command finishes the job without redeploying
#      what is already recorded.
#   B. Recovery paths (the ones docs/recovery-runbook.md marks as not run)
#      B1  code roll-back with `ctg upgrade --expected-hash`
#      B2  TTL extension, and `stellar contract restore` on an entry that is not archived
#      B3  artifacts roll-back with `ctg rollback --to`
#
# Usage:  scripts/stress-caatinga.sh                (runs everything, writes the evidence file)
#         SETUP_ONLY=1 scripts/stress-caatinga.sh   (prepares the scratch project and stops)
#         ONLY=A or ONLY=B                          (run one part; B alone does a clean deploy first)
# Needs:  jq, python3, the Stellar CLI, node, a funded identity (OWNER, default heranca-titular),
#         the built WASM files (`npm run build`; the script builds them if they are missing).
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
export NO_COLOR=1

OWNER=${OWNER:-heranca-titular}
NET=testnet
PROXY_PORT=${PROXY_PORT:-8011}
PROXY=http://127.0.0.1:$PROXY_PORT
REAL_RPC=https://soroban-testnet.stellar.org
STAMP=$(date +%Y%m%d-%H%M%S)
WORK=${WORK:-$(mktemp -d "${TMPDIR:-/tmp}/caatinga-stress.XXXXXX")}
EVIDENCE=${EVIDENCE:-$ROOT/docs/evidence/stress-caatinga-$STAMP.txt}
CONTRACTS="verifier registry vault trigger"
WASM_REL=target/wasm32v1-none/release
DEPLOY_FLAGS="--network $NET --source $OWNER --no-generate --no-sync-env"
RESULTS=()
PROXY_PID=""

mkdir -p "$(dirname "$EVIDENCE")"
exec > >(tee "$EVIDENCE") 2>&1

quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$" || true; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
note() { printf "   %s\n" "$*"; }
record() { RESULTS+=("$1|$2|$3"); printf "   -> %s: %s (%s)\n" "$1" "$2" "$3"; }
ctg() { (cd "$WORK" && npx ctg "$@") 2>&1 | quiet; }
art() { jq -r "$1" "$WORK/caatinga.artifacts.json" 2>/dev/null; }
count_deployed() { art ".networks.$NET.contracts | length" || echo 0; }
contract_id() { art ".networks.$NET.contracts.$1.contractId"; }
wasm_hash() { art ".networks.$NET.contracts.$1.wasmHash"; }
# An empty artifacts file (ctg deploy refuses to run without one), keeping the dependency graph.
reset_artifacts() { jq '.networks.testnet.contracts = {}' "$ROOT/caatinga.artifacts.json" > "$WORK/caatinga.artifacts.json"; }
set_rpc() { sed -i "s#rpcUrl: \"$NET_RPC_CURRENT\"#rpcUrl: \"$1\"#" "$WORK/caatinga.config.ts"; NET_RPC_CURRENT=$1; }
NET_RPC_CURRENT=$REAL_RPC

cleanup() {
  [ -n "$PROXY_PID" ] && kill "$PROXY_PID" 2>/dev/null
  echo; echo "Scratch project kept at $WORK (contracts in it are throwaway testnet deployments)."
}
trap cleanup EXIT

summary() {
  step "Summary"
  printf "%-6s | %-9s | %s\n" "Check" "Result" "Detail"
  for r in "${RESULTS[@]}"; do IFS='|' read -r a b c <<<"$r"; printf "%-6s | %-9s | %s\n" "$a" "$b" "$c"; done
  echo; echo "Evidence: $EVIDENCE"
}

# ---------------------------------------------------------------- setup

step "Environment"
note "Caatinga $(cd "$ROOT" && npx ctg --version 2>/dev/null | tail -1), Stellar CLI $(stellar --version | head -1), identity $OWNER, network $NET"
note "Scratch project: $WORK"
for tool in jq python3 stellar node; do command -v $tool >/dev/null || { echo "missing: $tool"; exit 1; }; done
stellar keys address "$OWNER" >/dev/null 2>&1 || { echo "identity $OWNER not found"; exit 1; }

missing=0
for c in $CONTRACTS; do [ -f "contracts/$c/$WASM_REL/$c.wasm" ] || missing=1; done
if [ $missing = 1 ]; then step "Building the contracts (WASM not found)"; npm run build 2>&1 | quiet | tail -5; fi
for c in $CONTRACTS; do [ -f "contracts/$c/$WASM_REL/$c.wasm" ] || { echo "no WASM for $c"; exit 1; }; done

cp caatinga.config.ts package.json "$WORK/"
cp -r circuits "$WORK/circuits"
ln -s "$ROOT/node_modules" "$WORK/node_modules"
for c in $CONTRACTS; do
  mkdir -p "$WORK/contracts/$c/$WASM_REL"
  cp "contracts/$c/$WASM_REL/$c.wasm" "$WORK/contracts/$c/$WASM_REL/"
done
# bindings are not generated in the scratch project
sed -i '/frontend: {/,/},/d' "$WORK/caatinga.config.ts"
reset_artifacts
note "Scratch project ready; the real artifacts file is untouched."
[ "${SETUP_ONLY:-0}" = 1 ] && { echo "SETUP_ONLY=1: stopping here."; exit 0; }

full_deploy() { ctg deploy $DEPLOY_FLAGS "$@"; }

start_proxy() {
  PORT=$PROXY_PORT UPSTREAM=$REAL_RPC node scripts/flaky-rpc.mjs >"$WORK/proxy.log" 2>&1 &
  PROXY_PID=$!
  for _ in $(seq 20); do curl -s -o /dev/null "$PROXY/__up" && return 0; sleep 0.3; done
  echo "proxy did not start"; return 1
}

# Starts `ctg deploy` in its own process group and waits until $1 contracts are recorded.
# Sets DEPLOY_PID. Returns 1 if the deploy finished before reaching that point.
start_deploy_until() {
  (cd "$WORK" && exec setsid npx ctg deploy $DEPLOY_FLAGS >"$WORK/deploy.log" 2>&1) &
  DEPLOY_PID=$!
  local t=0
  while [ "$(count_deployed)" -lt "$1" ]; do
    kill -0 $DEPLOY_PID 2>/dev/null || return 1
    sleep 0.3; t=$((t+1)); [ $t -gt 400 ] && return 1
  done
  return 0
}

snapshot_ids() { for c in $CONTRACTS; do printf "%s=%s\n" "$c" "$(contract_id $c)"; done | sed 's/=null$/=-/;s/=$/=-/'; }

# ---------------------------------------------------------------- A

run_a() {
  step "A1. The RPC goes down in the middle of ctg deploy"
  reset_artifacts
  start_proxy || return
  set_rpc "$PROXY"
  if start_deploy_until 2; then
    note "$(count_deployed) contract(s) recorded; taking the RPC down"
    curl -s -X POST "$PROXY/__down" >/dev/null
    t=0; while kill -0 $DEPLOY_PID 2>/dev/null && [ $t -lt 120 ]; do sleep 1; t=$((t+1)); done
    if kill -0 $DEPLOY_PID 2>/dev/null; then
      note "ctg was still running after 120 s with the RPC down; stopping it"
      kill -9 -- -$DEPLOY_PID 2>/dev/null; record A1-exit "OBSERVED" "ctg hangs 120 s+ while the RPC is down"
    else
      wait $DEPLOY_PID; code=$?
      record A1-exit "OBSERVED" "ctg exited with code $code after ${t}s of outage"
    fi
    note "last lines of the deploy output:"; tail -6 "$WORK/deploy.log" | sed 's/^/     | /'
    curl -s -X POST "$PROXY/__up" >/dev/null
    before=$(snapshot_ids); echo "$before" | sed 's/^/     before: /'
    note "artifacts valid JSON: $(jq -e . "$WORK/caatinga.artifacts.json" >/dev/null 2>&1 && echo yes || echo NO)"
    ls "$WORK" | grep -i "lock" | sed 's/^/     lock file left: /'
    note "re-running the same command with the RPC back"
    set_rpc "$REAL_RPC"
    full_deploy | tail -8 | sed 's/^/     | /'
    after=$(snapshot_ids); echo "$after" | sed 's/^/     after:  /'
    kept=1
    while IFS='=' read -r c id; do [ "$id" = "-" ] && continue
      [ "$(echo "$after" | grep "^$c=" | cut -d= -f2)" = "$id" ] || kept=0; done <<<"$before"
    [ $kept = 1 ] && record A1-ids PASS "IDs recorded before the outage were kept" || record A1-ids FAIL "a recorded contract was redeployed with a new ID"
    [ "$(count_deployed)" = 4 ] && record A1-done PASS "all four contracts recorded after the re-run" || record A1-done FAIL "$(count_deployed) of 4 recorded"
    ctg smoke --network $NET --source $OWNER | tail -4 | sed 's/^/     | /'
  else
    record A1 SKIPPED "deploy finished before the outage could be injected"
  fi

  step "A2. The ctg process is killed (SIGKILL) in the middle of ctg deploy"
  reset_artifacts; set_rpc "$REAL_RPC"
  if start_deploy_until 2; then
    kill -9 -- -$DEPLOY_PID 2>/dev/null; wait $DEPLOY_PID 2>/dev/null
    note "killed with $(count_deployed) contract(s) recorded"
    before=$(snapshot_ids); echo "$before" | sed 's/^/     before: /'
    note "artifacts valid JSON: $(jq -e . "$WORK/caatinga.artifacts.json" >/dev/null 2>&1 && echo yes || echo NO)"
    locks=$(ls -A "$WORK" | grep -i "lock" || true)
    [ -n "$locks" ] && record A2-lock OBSERVED "lock left behind: $locks" || record A2-lock OBSERVED "no lock file left behind"
    note "re-running the same command"
    full_deploy | tail -8 | sed 's/^/     | /'
    after=$(snapshot_ids); echo "$after" | sed 's/^/     after:  /'
    kept=1
    while IFS='=' read -r c id; do [ "$id" = "-" ] && continue
      [ "$(echo "$after" | grep "^$c=" | cut -d= -f2)" = "$id" ] || kept=0; done <<<"$before"
    [ $kept = 1 ] && record A2-ids PASS "IDs recorded before the kill were kept" || record A2-ids FAIL "a recorded contract was redeployed with a new ID"
    [ "$(count_deployed)" = 4 ] && record A2-done PASS "all four contracts recorded after the re-run" || record A2-done FAIL "$(count_deployed) of 4 recorded"
    note "A kill between the on-chain deploy and the artifacts write would leave an unrecorded contract; that window is not measurable from outside."
  else
    record A2 SKIPPED "deploy finished before it could be killed"
  fi
  [ -n "$PROXY_PID" ] && { kill "$PROXY_PID" 2>/dev/null; PROXY_PID=""; }
  step "A3. Clean up: complete deploy on the real RPC"
  [ "$(count_deployed)" = 4 ] || full_deploy | tail -5 | sed 's/^/     | /'
  ctg smoke --network $NET --source $OWNER | tail -4 | sed 's/^/     | /'
}

# ---------------------------------------------------------------- B

make_v2() { # same code plus a custom section: valid WASM with another hash
  python3 - "$1" "$2" <<'PY'
import sys
src, dst = sys.argv[1], sys.argv[2]
data = open(src, "rb").read()
name, payload = b"caatinga_stress", b"v2"
body = bytes([len(name)]) + name + payload
open(dst, "wb").write(data + b"\x00" + bytes([len(body)]) + body)
PY
}

run_b() {
  if [ "$(count_deployed)" != 4 ]; then step "B0. Clean deploy of the four contracts"; set_rpc "$REAL_RPC"; full_deploy | tail -5 | sed 's/^/     | /'; fi
  VAULT_WASM="$WORK/contracts/vault/$WASM_REL/vault.wasm"
  cp "$VAULT_WASM" "$WORK/vault.v1.wasm"
  H1=$(wasm_hash vault); VAULT_ID=$(contract_id vault)

  step "B1. Code roll-back with ctg upgrade --expected-hash"
  note "vault $VAULT_ID, recorded hash $H1"
  make_v2 "$WORK/vault.v1.wasm" "$VAULT_WASM"
  out=$(ctg upgrade vault --network $NET --source $OWNER --no-build --expected-hash "$H1")
  echo "$out" | tail -3 | sed 's/^/     | /'
  [ "$(wasm_hash vault)" = "$H1" ] && record B1-guard PASS "--expected-hash refused a build that differs from the expected hash" || record B1-guard FAIL "upgrade went ahead with the wrong hash"
  ctg upgrade vault --network $NET --source $OWNER --no-build | tail -3 | sed 's/^/     | /'
  H2=$(wasm_hash vault)
  [ "$H2" != "$H1" ] && [ "$H2" != null ] && record B1-up PASS "upgraded in place: $H1 -> $H2, same ID $(contract_id vault)" || record B1-up FAIL "hash did not change"
  ctg smoke --network $NET --source $OWNER | tail -3 | sed 's/^/     | /'
  note "rolling back: restore the v1 build and upgrade with the expected hash"
  cp "$WORK/vault.v1.wasm" "$VAULT_WASM"
  ctg upgrade vault --network $NET --source $OWNER --no-build --expected-hash "$H1" | tail -3 | sed 's/^/     | /'
  [ "$(wasm_hash vault)" = "$H1" ] && [ "$(contract_id vault)" = "$VAULT_ID" ] && record B1-back PASS "back on $H1, same ID" || record B1-back FAIL "hash or ID differs after the roll-back"
  ctg inspect vault --network $NET | tail -8 | sed 's/^/     | /'
  ctg read vault.links --network $NET --source $OWNER | tail -2 | sed 's/^/     | /'

  step "B2. TTL extension and stellar contract restore on a live entry"
  ext=$(stellar contract extend --id "$VAULT_ID" --ledgers-to-extend 600000 --source-account $OWNER --network $NET 2>&1 | tail -2)
  note "extend: $ext"
  echo "$ext" | grep -Eq "^[0-9]+$|[0-9]{6,}" && record B2-extend PASS "extend returned a new live-until ledger" || record B2-extend OBSERVED "$ext"
  res=$(stellar contract restore --id "$VAULT_ID" --source-account $OWNER --network $NET 2>&1 | tail -3)
  note "restore on a live (not archived) entry: $res"
  record B2-restore OBSERVED "restore on a live entry: $(echo "$res" | tail -1 | cut -c1-120). A real archived entry is not reproducible here: it needs the TTL to run out."

  step "B3. Artifacts roll-back with ctg rollback --to"
  OLD=$(contract_id vault)
  ctg deploy vault --upgrade $DEPLOY_FLAGS --no-wire | tail -4 | sed 's/^/     | /'
  NEW=$(contract_id vault)
  [ "$NEW" != "$OLD" ] && record B3-new PASS "redeploy gave a new vault ID, history keeps $OLD" || record B3-new FAIL "vault ID did not change"
  note "history entries for vault: $(art ".networks.$NET.contracts.vault.history | length")"
  ctg rollback vault --network $NET --to "$OLD" | tail -3 | sed 's/^/     | /'
  [ "$(contract_id vault)" = "$OLD" ] && record B3-back PASS "artifacts point to $OLD again" || record B3-back FAIL "artifacts still point to $(contract_id vault)"
  ctg read vault.links --network $NET --source $OWNER | tail -2 | sed 's/^/     | /'
  note "ctg rollback changes the artifacts file only; the redeployed vault $NEW stays on-chain, unreferenced."
}

case "${ONLY:-}" in
  A) run_a ;;
  B) run_b ;;
  *) run_a; run_b ;;
esac
summary
