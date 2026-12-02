#!/usr/bin/env bash
# Teste automatizado do circuito: o witness só existe para entradas válidas.
# Casos inválidos (segredo vazado com outro destino, raiz/parte/nullifier
# adulterados) precisam falhar na geração do witness, antes de qualquer prova.
# Pré-requisito: `ctg zk build heir_membership` e tools/heir-tree compilado.
set -uo pipefail
cd "$(dirname "$0")/.."
T=tools/heir-tree/target/release/heir-tree
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
cp -r .artifacts/zk/heir_membership/main_js/. "$W/"
echo '{"type":"commonjs"}' > "$W/package.json"   # friction log #3
C0=CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37
C1=CBRSDBTE4LJD4ZWQW4RROI4UGJ2ZNL4P42TNAFM3O7CDGZPLLKY5DST6
ATTACKER=CA4ZKGVB2DCXEYEBYVCEJSZVKONM7PNC7DKZMCAY6J47P6P7USLJ6XDT
$T plan --plan-id 7 --heirs 6000:$C0,4000:$C1 --out "$W/plan.json" >/dev/null
fail=0
check() { # $1 = descrição, $2 = esperado (ok|falha), resto = args do heir-tree input
  local desc=$1 want=$2; shift 2
  $T input --plan "$W/plan.json" --out "$W/in.json" "$@" >/dev/null
  if node "$W/generate_witness.js" "$W/main.wasm" "$W/in.json" "$W/w.wtns" >/dev/null 2>&1; then got=ok; else got=falha; fi
  if [ "$got" = "$want" ]; then echo "ok    $desc ($got)"; else echo "ERRO  $desc: esperado $want, veio $got"; fail=1; fi
}
check "herdeiro 0 com o próprio destino"            ok    --heir 0
check "herdeiro 1 com o próprio destino"            ok    --heir 1
check "segredo vazado, destino do atacante"         falha --heir 0 --recipient $ATTACKER
check "segredo do herdeiro 0, destino do herdeiro 1" falha --heir 0 --recipient $C1
check "raiz adulterada"                             falha --heir 0 --tamper root
check "parte (bps) adulterada"                      falha --heir 0 --tamper bps
check "nullifier adulterado"                        falha --heir 0 --tamper nullifier
check "recipient_hash adulterado"                   falha --heir 0 --tamper recipient_hash
exit $fail
