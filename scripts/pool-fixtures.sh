#!/usr/bin/env bash
# Generates contracts/pool/test_fixtures: real Groth16 proofs for the pool tests.
# Only public data is written there (commitments, proofs, public signals); the
# secrets, spend keys and kits stay in a temp dir that is deleted on exit.
#
# Scenario (unit = 10^7, 7 decimals):
#   plan 1: heir A 110 tokens (notes 100 + 10), heir B 100 (note 100)
#   plan 2: heir C 10 (note 10)
#   plan 3: heir D 10 (note 10), stays active (owner exit)
# Deposits in this order: plan 1, plan 2, plan 3 (deposits_<plan>.json).
# Released order in the tests: plan 1, then plan 2.
# Prerequisites: both pool circuits built with `ctg zk build`, tools/pool built.
set -euo pipefail
cd "$(dirname "$0")/.."
T=tools/pool/target/release/pool-tool
SNARKJS=${SNARKJS:-$HOME/.caatinga/zk-tools/snarkjs-0.7.5/node_modules/.bin/snarkjs}
F=contracts/pool/test_fixtures
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
R1=CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37
R2=CBRSDBTE4LJD4ZWQW4RROI4UGJ2ZNL4P42TNAFM3O7CDGZPLLKY5DST6
rm -rf "$F"; mkdir -p "$F"
for h in A B C D; do $T keygen --out "$W/$h.json" >/dev/null; done
pk() { node -e 'console.log(require(process.argv[1]).pk)' "$W/$1.json"; }
$T notes --plan-id 1 --unit 10000000 --heirs "$(pk A):110,$(pk B):100" --out "$W/n1.json" >/dev/null
$T notes --plan-id 2 --unit 10000000 --heirs "$(pk C):10" --out "$W/n2.json" >/dev/null
$T notes --plan-id 3 --unit 10000000 --heirs "$(pk D):10" --out "$W/n3.json" >/dev/null
$T deposits --notes "$W/n1.json" --tree "$W/tree.json" > "$F/deposits_1.json"
cp "$W/tree.json" "$W/tree_after_1.json"
$T deposits --notes "$W/n2.json" --tree "$W/tree.json" > "$F/deposits_2.json"
$T deposits --notes "$W/n3.json" --tree "$W/tree.json" > "$F/deposits_3.json"
$T kit --notes "$W/n1.json" --heir 0 --out "$W/kitA.json" >/dev/null
$T kit --notes "$W/n1.json" --heir 1 --out "$W/kitB.json" >/dev/null
$T kit --notes "$W/n2.json" --heir 0 --out "$W/kitC.json" >/dev/null
$T kit --notes "$W/n3.json" --heir 0 --out "$W/kitD.json" >/dev/null
echo '["1","2"]' > "$W/rel12.json"; echo '["1"]' > "$W/rel1.json"; echo '["0","2"]' > "$W/rel_frozen1.json"

prove() { # $1 = name, $2 = circuit, rest = pool-tool args
  local name=$1 c=$2; shift 2
  mkdir -p "$F/$name"
  $T "$@" --out "$W/in.json" >/dev/null
  "$SNARKJS" groth16 fullprove "$W/in.json" ".artifacts/zk/$c/main_js/main.wasm" ".artifacts/zk/$c/circuit_final.zkey" "$F/$name/proof.json" "$F/$name/public.json" >/dev/null
  echo "$name"
}
# Heir withdrawals
prove w_a100   note_withdraw withdraw-input --kit "$W/kitA.json" --key "$W/A.json" --note 0 --tree "$W/tree.json" --released "$W/rel12.json" --recipient $R1
prove w_a10_old note_withdraw withdraw-input --kit "$W/kitA.json" --key "$W/A.json" --note 1 --tree "$W/tree_after_1.json" --released "$W/rel1.json" --recipient $R1
prove w_b100   note_withdraw withdraw-input --kit "$W/kitB.json" --key "$W/B.json" --note 0 --tree "$W/tree.json" --released "$W/rel12.json" --recipient $R2
prove w_c10_after_freeze note_withdraw withdraw-input --kit "$W/kitC.json" --key "$W/C.json" --note 0 --tree "$W/tree.json" --released "$W/rel_frozen1.json" --recipient $R2
# Exits (no spend key)
prove e_d10    note_exit exit-input --kit "$W/kitD.json" --note 0 --tree "$W/tree.json"
prove e_b100   note_exit exit-input --kit "$W/kitB.json" --note 0 --tree "$W/tree.json"
prove e_a100   note_exit exit-input --kit "$W/kitA.json" --note 0 --tree "$W/tree.json"
echo "$R1" > "$F/r1.txt"; echo "$R2" > "$F/r2.txt"
echo "fixtures written to $F"
