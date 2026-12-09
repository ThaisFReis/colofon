#!/usr/bin/env bash
# Multi-network test: the same four-contract graph on testnet and on a local network.
#
# Starts a local Stellar network in Docker (stellar/quickstart) and, in a throwaway
# project with both networks in the config, checks that Caatinga keeps them apart:
#   1. deploy to testnet, then to local: separate IDs, both in one artifacts file,
#      and the testnet entries do not change when local is deployed
#   2. status and smoke per network
#   3. an upgrade on local leaves the testnet WASM hash alone
#   4. the local chain is reset (container restarted): what do status, smoke and a
#      plain `ctg deploy` say about artifacts that point to contracts that no longer exist,
#      and does `ctg deploy --upgrade` recover without touching testnet
#
# Cost: about 0.03 XLM of testnet fees; the local network is free. Needs Docker and the
# stellar/quickstart image (about 2.2 GB, `docker pull stellar/quickstart:latest`).
#
# Usage:  scripts/stress-multinet.sh
#         SETUP_ONLY=1 scripts/stress-multinet.sh   (generate the project, no network, no Docker)
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
export NO_COLOR=1
OWNER=${OWNER:-heranca-titular}
WASM_REL=target/wasm32v1-none/release
CONTAINER=stellar-stress
LOCAL_RPC=http://localhost:8000/rpc
STAMP=$(date +%Y%m%d-%H%M%S)
EVIDENCE=${EVIDENCE:-$ROOT/docs/evidence/stress-multinet-$STAMP.txt}
mkdir -p "$(dirname "$EVIDENCE")"
exec > >(tee "$EVIDENCE") 2>&1
. scripts/stress/lib.sh
WORK=${WORK:-$(mktemp -d "${TMPDIR:-/tmp}/caatinga-multinet.XXXXXX")}

cleanup() { docker rm -f $CONTAINER >/dev/null 2>&1; echo; echo "Scratch project kept at $WORK."; }
trap cleanup EXIT

ids() { art ".networks.$1.contracts | map_values(.contractId) | tojson"; }
hashes() { art ".networks.$1.contracts | map_values(.wasmHash) | tojson"; }

start_local() {
  docker rm -f $CONTAINER >/dev/null 2>&1
  docker run -d --rm -p 8000:8000 --name $CONTAINER stellar/quickstart:latest --local --enable rpc,horizon >/dev/null || return 1
  local t=0
  until [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' $LOCAL_RPC)" = 200 ] \
     && curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' $LOCAL_RPC | grep -q healthy; do
    sleep 3; t=$((t+3)); [ $t -ge 240 ] && { echo "local network not healthy after 240 s"; return 1; }
  done
  note "local network healthy after ${t}s"
  # friendbot can lag behind the RPC
  for _ in $(seq 20); do stellar keys fund "$OWNER" --network local >/dev/null 2>&1 && return 0; sleep 3; done
  echo "could not fund $OWNER on local"; return 1
}

step "Environment"
check_tools
note "Caatinga $(npx ctg --version 2>/dev/null | tail -1), Stellar CLI $(stellar --version | head -1 | cut -c1-14), identity $OWNER"
note "Scratch project: $WORK"
prepare_work
cp caatinga.config.ts "$WORK/"
python3 - "$WORK" "$ROOT" <<'PY'
import json, re, sys
work, root = sys.argv[1], sys.argv[2]
p = f"{work}/caatinga.config.ts"
s = open(p).read()
s = re.sub(r"\n  frontend: \{.*?\n  \},", "", s, flags=re.S)
local = '''    local: {
      rpcUrl: "http://localhost:8000/rpc",
      networkPassphrase: "Standalone Network ; February 2017"
    },
'''
assert "    mainnet: {" in s
s = s.replace("    mainnet: {", local + "    mainnet: {", 1)
open(p, "w").write(s)
a = json.load(open(f"{root}/caatinga.artifacts.json"))
t = a["networks"]["testnet"]
a["networks"] = {"testnet": {**t, "contracts": {}}, "local": {**t, "contracts": {}}}
json.dump(a, open(f"{work}/caatinga.artifacts.json", "w"), indent=2)
PY
[ "${SETUP_ONLY:-0}" = 1 ] && { note "SETUP_ONLY=1: project generated, stopping."; exit 0; }
docker image inspect stellar/quickstart:latest >/dev/null 2>&1 || { echo "pull the image first: docker pull stellar/quickstart:latest"; exit 1; }

step "Start the local network"
start_local || exit 1

FLAGS="--source $OWNER --no-generate --no-sync-env"

step "1. Deploy to testnet, then to local"
ctg deploy --network testnet $FLAGS | tail -3 | sed 's/^/     | /'
T1=$(ids testnet); TH1=$(hashes testnet)
[ "$(art '.networks.testnet.contracts | length')" = 4 ] && record N1-testnet PASS "4 contracts on testnet" || record N1-testnet FAIL "testnet deploy incomplete"
t=$(now); out=$(ctg deploy --network local $FLAGS); dt=$(elapsed $t)
echo "$out" | tail -6 | sed 's/^/     | /'
[ "$(art '.networks.local.contracts | length')" = 4 ] && record N1-local PASS "4 contracts on local in ${dt}s" || record N1-local FAIL "local deploy incomplete: $(echo "$out" | grep -i 'code:' | head -1)"
[ "$(ids testnet)" = "$T1" ] && record N1-isolated PASS "testnet entries unchanged by the local deploy" || record N1-isolated FAIL "testnet entries changed"
same=$(jq -n --argjson a "$(ids testnet)" --argjson b "$(ids local)" '[$a|keys[] as $k | select($a[$k] == $b[$k])] | length')
[ "$same" = 0 ] && record N1-ids PASS "no contract ID is shared between the networks" || record N1-ids FAIL "$same shared IDs"
art '.networks | keys | join(", ")' | sed 's/^/     networks in artifacts: /'

step "2. Status and smoke per network"
for n in testnet local; do
  ctg status --network $n | tail -7 | sed "s/^/     [$n] | /"
  ctg smoke --network $n --source $OWNER | tail -3 | sed "s/^/     [$n] | /"
done

step "3. Upgrade on local leaves testnet alone"
VW="$WORK/contracts/vault/$WASM_REL/vault.wasm"; cp "$VW" "$WORK/vault.v1.wasm"
python3 - "$WORK/vault.v1.wasm" "$VW" <<'PY'
import sys
data = open(sys.argv[1], "rb").read()
name, payload = b"caatinga_stress", b"v2"
body = bytes([len(name)]) + name + payload
open(sys.argv[2], "wb").write(data + b"\x00" + bytes([len(body)]) + body)
PY
LH=$(NETWORK=local wasm_hash vault)
ctg upgrade vault --network local --source $OWNER --no-build | tail -3 | sed 's/^/     | /'
LH2=$(NETWORK=local wasm_hash vault)
[ "$LH2" != "$LH" ] && record N3-local PASS "local vault hash changed" || record N3-local FAIL "local vault hash did not change"
[ "$(hashes testnet)" = "$TH1" ] && record N3-isolated PASS "testnet hashes unchanged by the local upgrade" || record N3-isolated FAIL "testnet hashes changed"
cp "$WORK/vault.v1.wasm" "$VW"

step "4. The local chain is reset (container restarted)"
L_BEFORE=$(ids local)
docker rm -f $CONTAINER >/dev/null 2>&1
start_local || exit 1
note "artifacts still list the old local IDs; the new chain has none of them"
ctg status --network local | tail -8 | sed 's/^/     status | /'
out=$(ctg smoke --network local --source $OWNER); echo "$out" | tail -4 | sed 's/^/     smoke  | /'
echo "$out" | grep -qi "passed" && record N4-smoke FAIL "smoke passed against contracts that no longer exist" || record N4-smoke PASS "smoke fails on a reset chain"
out=$(ctg deploy --network local $FLAGS); echo "$out" | tail -5 | sed 's/^/     deploy | /'
[ "$(ids local)" = "$L_BEFORE" ] && record N4-plain OBSERVED "a plain deploy kept the stale local IDs (it does not notice the reset)" || record N4-plain OBSERVED "a plain deploy replaced the local IDs"
out=$(ctg deploy --network local $FLAGS --upgrade); echo "$out" | tail -4 | sed 's/^/     --upgrade | /'
ctg smoke --network local --source $OWNER | tail -3 | sed 's/^/     smoke  | /'
[ "$(ids local)" != "$L_BEFORE" ] && record N4-recover PASS "--upgrade redeployed local with new IDs" || record N4-recover FAIL "local IDs unchanged"
[ "$(ids testnet)" = "$T1" ] && record N4-isolated PASS "testnet entries untouched through the reset and recovery" || record N4-isolated FAIL "testnet entries changed"

summary
