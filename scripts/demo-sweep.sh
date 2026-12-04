#!/usr/bin/env bash
# Unclaimed shares: an heir plan where nobody claims. After the claim window the
# keeper sends the rest to the estate account the guardians designated.
# Prerequisites: scripts/e2e-zk.sh already ran (it provides the tree root), and
# in another terminal:
#   (cd keeper && KEEPER_IDENTITY=heranca-keeper INTERVAL_MS=5000 npm start)
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
API=${API:-http://127.0.0.1:8787}
OWNER=heranca-titular; ISSUER=heranca-emissor; ESTATE=heranca-espolio
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
ROOT=$(jq -r .root "${PLAN_JSON:-.demo/plan1/plan.json}")
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
vault_state() { npx ctg read vault.plan_state $NET --source $OWNER --no-resolve-aliases -- --plan_id $PLAN 2>&1 | quiet | tail -1; }
wait_for() { # $1 = jq filter over /plans/:id, $2 = expected, $3 = timeout in seconds
  local t=0; until [ "$(curl -s "$API/plans/$PLAN" | jq -r "$1")" = "$2" ]; do sleep 3; t=$((t+3)); [ $t -ge "$3" ] && { echo "timeout waiting for $2"; return 1; }; done
  echo "reached $2 (after ${t}s)"
}

SAC=$(stellar contract id asset --asset "TUSDC:$(addr $ISSUER)" $NET 2>/dev/null)
balance() { stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $ESTATE)" 2>/dev/null; }
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "TUSDC:$(addr $ISSUER)" --amount 1000000000 $NET >/dev/null 2>&1

step "Heir plan: claim window 60s, estate contest window 20s"
CONFIG=$(jq -nc --arg asset "$SAC" --arg root "$ROOT" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  '{asset:$asset, destination:{Heirs:$root}, guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:30, grace_secs:20, challenge_secs:20, claim_window_secs:60}')
PLAN=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tail -1 | grep -oE "[0-9]+$")
echo "plan $PLAN"
invoke vault.deposit $OWNER --plan_id $PLAN --from "$(addr $OWNER)" --amount 1000000000 | tail -1

step "The keeper opens the grace period; guardians confirm; the keeper executes"
wait_for .next.state Grace 150
invoke trigger.confirm_death $G1 --plan_id $PLAN --guardian "$(addr $G1)" | tail -1
invoke trigger.confirm_death $G2 --plan_id $PLAN --guardian "$(addr $G2)" | tail -1
wait_for .next.state Executed 120

step "Guardians designate the estate account"
DOC=$(printf 'sample letters testamentary, plan %s' "$PLAN" | sha256sum | cut -d' ' -f1)
invoke trigger.propose_estate $G1 --plan_id $PLAN --guardian "$(addr $G1)" --account "$(addr $ESTATE)" --doc_hash "$DOC" | tail -1
invoke trigger.approve_estate $G2 --plan_id $PLAN --guardian "$(addr $G2)" --account "$(addr $ESTATE)" --doc_hash "$DOC" | tail -1
BEFORE=$(balance); echo "estate balance before: $BEFORE"

step "Nobody claims. After both windows the keeper calls sweep on its own"
t=0; until vault_state | grep -q '"swept":true'; do sleep 5; t=$((t+5)); [ $t -ge 180 ] && { echo "timeout waiting for sweep"; exit 1; }; done
vault_state
echo "estate balance after: $(balance)"

step "Evidence: the keeper's sweep action for plan $PLAN"
curl -s $API/actions | jq -c --argjson p "$PLAN" '.[] | select(.plan_id==$p and .action=="sweep") | {action, status, tx_hash}'
