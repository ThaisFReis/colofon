#!/usr/bin/env bash
# Heir with a SMART ACCOUNT (C...) as recipient: no account to create and no trustline, and the keeper pays the fee.
# The receiving account is a Nido-shaped contract account (tools/nido/make-account.mjs), created BEFORE the plan, as a real
# heir would do with a passkey. It holds the plan's classic asset as a contract balance, so it needs no trustline.
# (Gasless heir on testnet: the keeper pays the fee of an heir's claim_zk.)
# Builds a plan with two heirs (60/40), releases it, then heir 1 claims through
# POST /plans/:id/claim-zk on a local keeper. Heir 1's XLM balance must not move.
# usage: PLAN_ID=<next registry id> scripts/demo-smart-heir.sh
#        RESUME=1 H1ADDR=<C...> PLAN_ID=<id> scripts/demo-smart-heir.sh   (claim only, plan already released)   (needs: cd tools/nido && npm ci; evidence in docs/evidence/)
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
EVIDENCE=docs/evidence/smart-account-heir-$(date +%Y%m%d-%H%M%S).txt
exec > >(tee "$EVIDENCE") 2>&1
NET="--network testnet"
PLAN_ID=${PLAN_ID:?set PLAN_ID (next Registry id)}
OWNER=${OWNER:-heranca-titular}; ISSUER=${ISSUER:-heranca-emissor}
H1=${H1:-heranca-herdeiro1}; H2=${H2:-heranca-herdeiro2}
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
KEEPER_ID=${KEEPER_ID:-heranca-keeper}
INACTIVITY=${INACTIVITY:-20}; GRACE=${GRACE:-20}
PORT=${PORT:-8790}; API=http://127.0.0.1:$PORT
DEMO=.demo/smart$PLAN_ID
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
xlm() { stellar contract invoke --id "$(stellar contract id asset --asset native $NET)" $NET --source $OWNER --send=no -- balance --id "$(addr $1)" 2>/dev/null | tr -d '"'; }
ASSET="TUSDC:$(addr $ISSUER)"
SAC=$(stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)

if [ -z "${RESUME:-}" ]; then   # RESUME=1 H1ADDR=C... skips to the claim of an already released plan
step "Heir 1 creates a smart account (C...), with no trustline"
H1ADDR=$(cd tools/nido && node --network-family-autoselection-attempt-timeout=5000 make-account.mjs 2>&1 | tail -1)
case "$H1ADDR" in C*) echo "heir 1 account: $H1ADDR" ;; *) echo "could not create the smart account: $H1ADDR"; exit 1 ;; esac

step "Plan $PLAN_ID: 60% heir 1 (smart account), 40% $H2; deposit 1,000 TUSDC"
for k in $OWNER $H2; do stellar tx new change-trust --source $k --line "$ASSET" $NET >/dev/null 2>&1; done
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 10000000000 $NET >/dev/null 2>&1
rm -rf "$DEMO"; mkdir -p "$DEMO"
tools/heir-tree/target/release/heir-tree plan --plan-id $PLAN_ID --heirs "6000:$H1ADDR,4000:$(addr $H2)" --out $DEMO/plan.json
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
fi

step "Heir 1 builds the proof (the recipient is bound to it)"
PLAN=$DEMO/plan.json scripts/prove-heir.sh 0 $H1ADDR $DEMO/heir0 >/dev/null
ARGS=$(node scripts/claim-args.mjs $DEMO/heir0)
BAD=$(node scripts/claim-args.mjs $DEMO/heir0 --tamper-proof)
body() { jq -nc --arg r "$H1ADDR" --argjson a "$1" '$a + {recipient:$r}'; }

step "Local keeper with a sponsorship budget (0.5 XLM a day)"
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then echo "port $PORT is already in use: stop that process first (a stale keeper would answer for this one)"; exit 1; fi
(cd keeper && KEEPER_IDENTITY=$KEEPER_ID KEEPER_SPONSOR_DAILY_STROOPS=5000000 PLAN_IDS=$PLAN_ID PORT=$PORT INTERVAL_MS=600000 DB_PATH=/tmp/sponsor-demo-$PLAN_ID.db npm start >/tmp/sponsor-keeper-$PLAN_ID.log 2>&1) &
KPID=$!
# npm starts node as a child: killing the subshell alone leaves the keeper listening, so stop whatever holds the port too.
stop_keeper() { kill $KPID 2>/dev/null; for p in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o "pid=[0-9]*" | cut -d= -f2 | sort -u); do kill "$p" 2>/dev/null; done; }
trap stop_keeper EXIT
for i in $(seq 1 30); do curl -s $API/sponsor >/dev/null 2>&1 && break; sleep 1; done
curl -s $API/sponsor; echo
# PLAN_IDS makes the keeper follow this plan at once; without it a fresh database must replay every event first
sleep 5

H1_XLM_BEFORE=n/a; KEEPER_XLM_BEFORE=$(xlm $KEEPER_ID); H1_TUSDC_BEFORE=$(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$H1ADDR" 2>/dev/null | tr -d '"')
step "Tampered proof: the keeper must refuse it before sending (no fee)"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/plans/$PLAN_ID/claim-zk -H 'content-type: application/json' -d "$(body "$BAD")"
step "Valid proof: the keeper pays the fee"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/plans/$PLAN_ID/claim-zk -H 'content-type: application/json' -d "$(body "$ARGS")"
step "Replay of the same proof"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/plans/$PLAN_ID/claim-zk -H 'content-type: application/json' -d "$(body "$ARGS")"

step "Result"
echo "heir 1 is a contract account with no XLM and no trustline: it paid nothing and created nothing"
echo "keeper XLM:   $KEEPER_XLM_BEFORE -> $(xlm $KEEPER_ID) stroops"
echo "heir 1 TUSDC: $H1_TUSDC_BEFORE -> $(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$H1ADDR" 2>/dev/null | tr -d '"') (expected +6000000000)"
curl -s $API/sponsor; echo
curl -s $API/actions | jq -c --argjson p $PLAN_ID '.[] | select(.plan_id==$p and (.action|test("claim")))'
