#!/usr/bin/env bash
# Demo ponta a ponta do fluxo ZK na testnet.
# Pré-requisitos: `ctg deploy` + `ctg wire` feitos; tools/heir-tree compilado.
# uso: PLAN_ID=<próximo id do Registro> scripts/e2e-zk.sh
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
PLAN_ID=${PLAN_ID:?defina PLAN_ID (próximo id do Registro; o 1º plano é 1)}
OWNER=${OWNER:-heranca-titular}; ISSUER=${ISSUER:-heranca-emissor}
H1=${H1:-heranca-herdeiro1}
H2=${H2:-heranca-h2-$(date +%Y%m%d%H%M%S)}   # conta nova a cada execução: começa sem trustline
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
KEEPER=${KEEPER:-heranca-keeper}    # qualquer conta: start_grace e execute não exigem permissão
INACTIVITY=${INACTIVITY:-20}; GRACE=${GRACE:-20}   # segundos, só para a demo
DEMO=.demo/plan$PLAN_ID
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
ensure_key() { addr "$1" >/dev/null || stellar keys generate "$1" --fund $NET 2>&1 | quiet; }
step() { printf "\n== %s\n" "$*"; }
# --no-resolve-aliases: o Caatinga 3.14 trata números e IDs C... como apelidos de
# identidade (friction log, itens 8 e 9); os endereços G são resolvidos aqui com addr().
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; return "${PIPESTATUS[0]}"; }
expect_fail() { # $1 = código esperado; stdin = saída do invoke
  local out; out=$(cat); echo "$out" | grep -E "✔|Error\(Contract" | tail -1
  echo "$out" | grep -q "Error(Contract, #$1)" && echo "→ rejeitado como esperado (#$1)" || { echo "→ FALHOU: esperava #$1"; return 1; }
}

step "Contas e ativo de teste TUSDC"
for k in $OWNER $ISSUER $H1 $H2 $G1 $G2 $G3 $KEEPER; do ensure_key $k; done
ASSET="TUSDC:$(addr $ISSUER)"
for k in $OWNER $H1; do stellar tx new change-trust --source $k --line "$ASSET" $NET >/dev/null 2>&1; done
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 10000000000 $NET >/dev/null 2>&1
SAC=$(stellar contract asset deploy --asset "$ASSET" --source $ISSUER $NET 2>/dev/null || stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)
echo "SAC TUSDC: $SAC   herdeiro 1: $H1   herdeiro 2: $H2 (sem trustline)"

step "Titular monta a árvore off-chain: 60% para $H1, 40% para $H2 (destino de cada um entra na folha)"
rm -rf "$DEMO"; mkdir -p "$DEMO"   # provas em cache de outra execução não valem para a árvore nova
tools/heir-tree/target/release/heir-tree plan --plan-id $PLAN_ID \
  --heirs "6000:$(addr $H1),4000:$(addr $H2)" --out $DEMO/plan.json
ROOT=$(jq -r .root $DEMO/plan.json)

step "Plano no Registro: só a raiz vai on-chain; 3 guardiões, maioria de 2, inatividade ${INACTIVITY}s, carência ${GRACE}s"
CONFIG=$(jq -nc --arg asset "$SAC" --arg root "$ROOT" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina "$INACTIVITY" --argjson gr "$GRACE" \
  '{asset:$asset, beneficiaries_root:$root, estate:null, guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr}')
GOT=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tee /dev/stderr | tail -1 | grep -oE "[0-9]+$")
[ "$GOT" = "$PLAN_ID" ] || { echo "Registro devolveu plano $GOT, esperado $PLAN_ID"; exit 1; }

step "Depósito de 1.000 TUSDC no Cofre"
invoke vault.deposit $OWNER --plan_id $PLAN_ID --from "$(addr $OWNER)" --amount 10000000000

step "Carência antes do prazo → TooEarly (#305)"
invoke trigger.start_grace $KEEPER --plan_id $PLAN_ID | expect_fail 305

step "Titular some: ${INACTIVITY}s sem check-in. O keeper abre a carência"
sleep $((INACTIVITY + 6))
invoke trigger.start_grace $KEEPER --plan_id $PLAN_ID

step "Guardiões confirmam o óbito (2 de 3)"
invoke trigger.confirm_death $G1 --plan_id $PLAN_ID --guardian "$(addr $G1)"
invoke trigger.execute $KEEPER --plan_id $PLAN_ID | expect_fail 305   # carência ainda corre
invoke trigger.confirm_death $G3 --plan_id $PLAN_ID --guardian "$(addr $G3)"

step "Carência vence (${GRACE}s). O keeper executa: o Gatilho libera o Cofre"
sleep $((GRACE + 6))
invoke trigger.execute $KEEPER --plan_id $PLAN_ID
npx ctg read trigger.state $NET --source $OWNER --no-resolve-aliases -- --plan_id $PLAN_ID 2>&1 | quiet | tail -1

claim() { # $1 = índice do herdeiro, $2 = identidade destino, $3 = quem envia a tx, $4 = extra
  local dir=$DEMO/heir$1
  [ -f $dir/proof.json ] || PLAN=$DEMO/plan.json scripts/prove-heir.sh "$1" "$2" "$dir" >/dev/null
  local args; args=$(node scripts/claim-args.mjs $dir ${4:-})
  invoke vault.claim_zk "$3" --plan_id $PLAN_ID --recipient "$(addr $2)" \
    --bps "$(jq -r .bps <<<"$args")" --nullifier "$(jq -r .nullifier <<<"$args")" \
    --proof "$(jq -c .proof <<<"$args")"
}

step "Segredo vazado (ex.: testamento público no probate): o atacante tenta gerar uma prova para si"
ATTACKER=${ATTACKER:-heranca-atacante}; ensure_key $ATTACKER
if PLAN=$DEMO/plan.json scripts/prove-heir.sh 0 $ATTACKER $DEMO/atacante >/dev/null 2>&1; then
  echo "→ FALHOU: gerou prova para o atacante"
else
  echo "→ impossível: com outro destino a folha não está na árvore, e o witness não existe"
fi

step "Prova adulterada (ponto C trocado) → InvalidProof (#110)"
claim 0 $H1 $H2 --tamper-proof | expect_fail 110
step "Herdeiro 1 reclama 60%; a tx é enviada por um terceiro ($H2), o destino está amarrado à prova"
claim 0 $H1 $H2
step "Replay da mesma prova → NullifierUsed (#109)"
claim 0 $H1 $H2 | expect_fail 109
step "Herdeiro 2 sem trustline → a SAC recusa (#13) e nada é gravado"
claim 1 $H2 $H2 | expect_fail 13
step "Herdeiro 2 cria a trustline e reclama 40%"
stellar tx new change-trust --source $H2 --line "$ASSET" $NET >/dev/null 2>&1
claim 1 $H2 $H2

step "Estado final"
npx ctg read vault.plan_state $NET --source $OWNER --no-resolve-aliases -- --plan_id $PLAN_ID 2>&1 | quiet | tail -1
for h in $H1 $H2; do echo "$h: $(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $h)" 2>/dev/null) stroops de TUSDC"; done
