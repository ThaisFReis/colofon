#!/usr/bin/env bash
# Backend bounty demo: the keeper automates a plan end to end while
# (1) the RPC goes down and comes back and (2) the Trigger contract is upgraded
# with `ctg upgrade`. Prerequisites, in other terminals:
#   node scripts/flaky-rpc.mjs
#   (cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
API=${API:-http://127.0.0.1:8787}; PROXY=${PROXY:-http://127.0.0.1:8001}
OWNER=heranca-titular; ISSUER=heranca-emissor; ESTATE=heranca-espolio
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
INACTIVITY=${INACTIVITY:-30}; GRACE=${GRACE:-60}; CHALLENGE=${CHALLENGE:-30}
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
state() { curl -s "$API/plans/$PLAN" | jq -r '.next.state // "?"'; }
wait_state() { # $1 = expected state, $2 = timeout in seconds
  local t=0; until [ "$(state)" = "$1" ]; do sleep 3; t=$((t+3)); [ $t -ge "$2" ] && { echo "timeout waiting for $1"; return 1; }; done
  echo "plan $PLAN in $1 (after ${t}s)"
}

step "Estate account (executor + heirs) with a TUSDC trustline"
stellar keys address $ESTATE >/dev/null 2>&1 || stellar keys generate $ESTATE --fund $NET 2>&1 | quiet
ASSET="TUSDC:$(addr $ISSUER)"
stellar tx new change-trust --source $ESTATE --line "$ASSET" $NET >/dev/null 2>&1
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 1000000000 $NET >/dev/null 2>&1
SAC=$(stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)

step "Plan with a designated estate: inactivity ${INACTIVITY}s, grace ${GRACE}s, 2 of 3 guardians"
CONFIG=$(jq -nc --arg asset "$SAC" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina "$INACTIVITY" --argjson gr "$GRACE" --argjson ch "$CHALLENGE" \
  '{asset:$asset, destination:"Designated", guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr, challenge_secs:$ch, claim_window_secs:86400}')
PLAN=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tail -1 | grep -oE "[0-9]+$")
echo "plan $PLAN"
invoke vault.deposit $OWNER --plan_id $PLAN --from "$(addr $OWNER)" --amount 1000000000 | tail -1

step "Failure: the RPC goes down for 25s (the keeper retries with backoff and recovers on its own)"
curl -s -X POST $PROXY/__down; sleep 25; curl -s -X POST $PROXY/__up
curl -s $API/health | jq -c '{ok, last_error}'

step "The keeper notices the inactivity and opens the grace period (nobody else acts)"
wait_state Grace 120

step "Guardians confirm (2 of 3)"
invoke trigger.confirm_death $G1 --plan_id $PLAN --guardian "$(addr $G1)" | tail -1
invoke trigger.confirm_death $G2 --plan_id $PLAN --guardian "$(addr $G2)" | tail -1

step "Trigger upgrade WITH THE KEEPER RUNNING (same contractId, new WASM)"
npx ctg build trigger 2>&1 | quiet | grep -i "built\|error"
npx ctg upgrade trigger $NET --source $OWNER 2>&1 | quiet | grep -i "upgrade complete\|wasm hash\|error"
sleep 3
curl -s $API/contracts | jq -c '.changes_seen[-1]'
npx ctg read trigger.version $NET --source $OWNER 2>&1 | quiet | tail -1

step "Grace period ends; the keeper executes on the upgraded contract"
wait_state Executed $((GRACE + 60))

step "After the death, guardians designate the estate account (only the document hash goes on-chain)"
DOC=$(printf 'sample letters testamentary, plan %s' "$PLAN" | sha256sum | cut -d' ' -f1)
invoke trigger.propose_estate $G1 --plan_id $PLAN --guardian "$(addr $G1)" --account "$(addr $ESTATE)" --doc_hash "$DOC" | tail -1
invoke trigger.approve_estate $G2 --plan_id $PLAN --guardian "$(addr $G2)" --account "$(addr $ESTATE)" --doc_hash "$DOC" | tail -1

step "Contest window (${CHALLENGE}s)"
sleep $((CHALLENGE + 6))

step "Anyone pays out the designated estate account"
invoke vault.claim_estate $OWNER --plan_id $PLAN | tail -1
echo "estate balance: $(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $ESTATE)" 2>/dev/null) stroops"

step "Evidence: keeper actions for plan $PLAN"
curl -s $API/actions | jq -c --argjson p "$PLAN" '.[] | select(.plan_id==$p) | {action, status, attempts, tx_hash, last_error}'
