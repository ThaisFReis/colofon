#!/usr/bin/env bash
# Build witness generators used by the local tests.
set -euo pipefail
cd "$(dirname "$0")/.."
for circuit in heir_membership note_withdraw note_exit; do
  out=".artifacts/zk/$circuit"
  mkdir -p "$out"
  circom "circuits/$circuit/main.circom" --prime bls12381 --O2 --wasm -o "$out"
done
