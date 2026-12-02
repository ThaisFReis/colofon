#!/usr/bin/env bash
# Demo do bounty Backend: o keeper automatiza um plano de ponta a ponta
# enquanto (1) o RPC cai e volta e (2) o contrato Gatilho é atualizado com
# `ctg upgrade`. Pré-requisitos, em outros terminais:
#   node scripts/flaky-rpc.mjs
#   (cd keeper && KEEPER_IDENTITY=heranca-keeper RPC_URL=http://127.0.0.1:8001 INTERVAL_MS=5000 npm start)
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
API=${API:-http://127.0.0.1:8787}; PROXY=${PROXY:-http://127.0.0.1:8001}
OWNER=heranca-titular; ISSUER=heranca-emissor; ESTATE=heranca-espolio
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
INACTIVITY=${INACTIVITY:-30}; GRACE=${GRACE:-60}
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
state() { curl -s "$API/plans/$PLAN" | jq -r '.next.state // "?"'; }
wait_state() { # $1 = estado esperado, $2 = timeout em segundos
  local t=0; until [ "$(state)" = "$1" ]; do sleep 3; t=$((t+3)); [ $t -ge "$2" ] && { echo "timeout esperando $1"; return 1; }; done
  echo "plano $PLAN em $1 (após ${t}s)"
}

step "Conta do espólio (inventariante + herdeiros) com trustline no TUSDC"
stellar keys address $ESTATE >/dev/null 2>&1 || stellar keys generate $ESTATE --fund $NET 2>&1 | quiet
ASSET="TUSDC:$(addr $ISSUER)"
stellar tx new change-trust --source $ESTATE --line "$ASSET" $NET >/dev/null 2>&1
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 1000000000 $NET >/dev/null 2>&1
SAC=$(stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)

step "Plano no modo espólio: inatividade ${INACTIVITY}s, carência ${GRACE}s, 2 de 3 guardiões"
CONFIG=$(jq -nc --arg asset "$SAC" --arg e "$(addr $ESTATE)" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina "$INACTIVITY" --argjson gr "$GRACE" \
  '{asset:$asset, beneficiaries_root:"0", estate:$e, guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr}')
PLAN=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tail -1 | grep -oE "[0-9]+$")
echo "plano $PLAN"
invoke vault.deposit $OWNER --plan_id $PLAN --from "$(addr $OWNER)" --amount 1000000000 | tail -1

step "Falha: o RPC cai por 25s (o keeper repete com backoff e se recupera sozinho)"
curl -s -X POST $PROXY/__down; sleep 25; curl -s -X POST $PROXY/__up
curl -s $API/health | jq -c '{ok, last_error}'

step "O keeper percebe a inatividade e abre a carência (ninguém mais age)"
wait_state Grace 120

step "Guardiões confirmam (2 de 3)"
invoke trigger.confirm_death $G1 --plan_id $PLAN --guardian "$(addr $G1)" | tail -1
invoke trigger.confirm_death $G2 --plan_id $PLAN --guardian "$(addr $G2)" | tail -1

step "Upgrade do Gatilho COM O KEEPER RODANDO (mesmo contractId, WASM novo)"
npx ctg build trigger 2>&1 | quiet | grep -i "built\|error"
npx ctg upgrade trigger $NET --source $OWNER 2>&1 | quiet | grep -i "upgrade complete\|wasm hash\|error"
sleep 3
curl -s $API/contracts | jq -c '.changes_seen[-1]'
npx ctg read trigger.version $NET --source $OWNER 2>&1 | quiet | tail -1

step "Carência vence; o keeper executa no contrato atualizado"
wait_state Executed $((GRACE + 60))

step "Qualquer pessoa paga o espólio (destino fixo no plano)"
invoke vault.claim_estate $OWNER --plan_id $PLAN | tail -1
echo "saldo do espólio: $(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $ESTATE)" 2>/dev/null) stroops"

step "Evidências: ações do keeper para o plano $PLAN"
curl -s $API/actions | jq -c --argjson p "$PLAN" '.[] | select(.plan_id==$p) | {action, status, attempts, tx_hash, last_error}'
