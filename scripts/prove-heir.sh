#!/usr/bin/env bash
# Gera a prova de um herdeiro a partir de .demo/plan.json.
# uso: scripts/prove-heir.sh <indice_do_herdeiro> <identidade_ou_endereco_destino> <dir_saida>
set -euo pipefail
cd "$(dirname "$0")/.."
IDX=$1; DEST=$2; OUT=$3
case "$DEST" in G*|C*) ADDR=$DEST ;; *) ADDR=$(stellar keys address "$DEST" 2>/dev/null) ;; esac
SNARKJS=${SNARKJS:-$HOME/.caatinga/zk-tools/snarkjs-0.7.5/node_modules/.bin/snarkjs}
A=.artifacts/zk/heir_membership
mkdir -p "$OUT"
tools/heir-tree/target/release/heir-tree input --plan "${PLAN:-.demo/plan.json}" --heir "$IDX" --recipient "$ADDR" --out "$OUT/input.json" >/dev/null
"$SNARKJS" groth16 fullprove "$OUT/input.json" "$A/main_js/main.wasm" "$A/circuit_final.zkey" "$OUT/proof.json" "$OUT/public.json"
echo "$ADDR" > "$OUT/recipient.txt"
echo "prova do herdeiro $IDX para $ADDR em $OUT"
