#!/usr/bin/env bash
# End to end on testnet, through the real heir screen: builds a plan with two heirs (60/40), releases it, then heir 1
# claims in headless Chromium: the page reads the kit, builds the proof, and the keeper submits the claim and pays the
# fee. No wallet is connected and heir 1's XLM balance must not move.
# Spends testnet XLM: a plan, a deposit, three confirmations and the sponsored claim (about 0.9 XLM in all).
# usage: PLAN_ID=<next registry id> scripts/e2e-heir-browser.sh   (evidence: docs/evidence/e2e-heir-browser-<time>.txt)
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
PLAN_ID=${PLAN_ID:?set PLAN_ID (next Registry id)}
OWNER=${OWNER:-heranca-titular}; ISSUER=${ISSUER:-heranca-emissor}
H1=${H1:-heranca-herdeiro1}; H2=${H2:-heranca-herdeiro2}
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
KEEPER_ID=${KEEPER_ID:-heranca-keeper}
INACTIVITY=${INACTIVITY:-20}; GRACE=${GRACE:-20}
PORT=${PORT:-8790}; API=http://127.0.0.1:$PORT
DEMO=.demo/browser$PLAN_ID
EVIDENCE=docs/evidence/e2e-heir-browser-$(date +%Y%m%d-%H%M%S).txt
exec > >(tee "$EVIDENCE") 2>&1
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
xlm() { stellar contract invoke --id "$(stellar contract id asset --asset native $NET)" $NET --source $OWNER --send=no -- balance --id "$(addr $1)" 2>/dev/null | tr -d '"'; }
ASSET="TUSDC:$(addr $ISSUER)"
SAC=$(stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)

step "Plan $PLAN_ID: 60% $H1, 40% $H2; deposit 1,000 TUSDC"
for k in $OWNER $H1 $H2; do stellar tx new change-trust --source $k --line "$ASSET" $NET >/dev/null 2>&1; done
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 10000000000 $NET >/dev/null 2>&1
rm -rf "$DEMO"; mkdir -p "$DEMO"
tools/heir-tree/target/release/heir-tree plan --plan-id $PLAN_ID --heirs "6000:$(addr $H1),4000:$(addr $H2)" --out $DEMO/plan.json
ROOT=$(jq -r .root $DEMO/plan.json)
CONFIG=$(jq -nc --arg asset "$SAC" --arg root "$ROOT" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina "$INACTIVITY" --argjson gr "$GRACE" \
  '{asset:$asset, destination:{Heirs:$root}, guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr, challenge_secs:60, claim_window_secs:86400}')
GOT=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tail -1 | grep -oE "[0-9]+$")
[ "$GOT" = "$PLAN_ID" ] || { echo "Registry returned plan $GOT, expected $PLAN_ID"; exit 1; }
invoke vault.deposit $OWNER --plan_id $PLAN_ID --from "$(addr $OWNER)" --amount 10000000000 | tail -1

step "Owner disappears; grace; guardians 2 of 3; execute"
sleep $((INACTIVITY + 6)); invoke trigger.start_grace $KEEPER_ID --plan_id $PLAN_ID | tail -1
invoke trigger.confirm_death $G1 --plan_id $PLAN_ID --guardian "$(addr $G1)" | tail -1
invoke trigger.confirm_death $G3 --plan_id $PLAN_ID --guardian "$(addr $G3)" | tail -1
sleep $((GRACE + 6)); invoke trigger.execute $KEEPER_ID --plan_id $PLAN_ID | tail -1

step "Local keeper with a sponsorship budget (0.5 XLM a day)"
(cd keeper && KEEPER_IDENTITY=$KEEPER_ID KEEPER_SPONSOR_DAILY_STROOPS=5000000 PORT=$PORT INTERVAL_MS=600000 DB_PATH=/tmp/browser-e2e-$PLAN_ID.db npm start >/tmp/browser-e2e-keeper-$PLAN_ID.log 2>&1) &
KPID=$!; trap 'kill $KPID 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -s $API/sponsor >/dev/null 2>&1 && break; sleep 1; done
curl -s $API/sponsor; echo
tusdc() { stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $1)" 2>/dev/null | tr -d '"'; }
H1_XLM_BEFORE=$(xlm $H1); KEEPER_XLM_BEFORE=$(xlm $KEEPER_ID); H1_TUSDC_BEFORE=$(tusdc $H1)

step "Heir 1 claims on the real heir screen in headless Chromium (no wallet)"
REGISTRY=$(jq -r .networks.testnet.contracts.registry.contractId caatinga.artifacts.json)
RESULT=$(cd app && node scripts/browser-claim.mjs "../$DEMO/plan.json" $PLAN_ID 0 $API "$REGISTRY")
echo "$RESULT" | jq .

step "Result"
H1_TUSDC_AFTER=$(tusdc $H1)
echo "heir 1 XLM:   $H1_XLM_BEFORE -> $(xlm $H1) stroops (must be equal: the heir paid nothing)"
echo "keeper XLM:   $KEEPER_XLM_BEFORE -> $(xlm $KEEPER_ID) stroops"
echo "heir 1 TUSDC: $H1_TUSDC_BEFORE -> $H1_TUSDC_AFTER (expected +6000000000)"
curl -s $API/sponsor; echo
curl -s $API/actions | jq -c --argjson p $PLAN_ID '.[] | select(.plan_id==$p and (.action|test("claim")))'
OK=1
[ "$(echo "$RESULT" | jq -r .ok)" = "true" ] || OK=0
[ "$(echo "$RESULT" | jq -r .kitClearedFromTextarea)" = "true" ] || OK=0
[ "$(echo "$RESULT" | jq -r .secretInPageText)" = "false" ] || OK=0
[ "$H1_XLM_BEFORE" = "$(xlm $H1)" ] || OK=0
[ "$((H1_TUSDC_AFTER - H1_TUSDC_BEFORE))" = "6000000000" ] || OK=0
echo; [ $OK = 1 ] && echo "PASS: the heir claimed 60% through the page, with no wallet and no fee" || echo "FAIL: see above"
[ $OK = 1 ]
