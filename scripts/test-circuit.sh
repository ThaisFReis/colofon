#!/usr/bin/env bash
# Automated circuit test: the witness only exists for valid inputs.
# Invalid cases (leaked secret with another recipient, tampered
# root/share/nullifier) must fail at witness generation, before any proof.
# Prerequisite: `ctg zk build heir_membership` and tools/heir-tree built.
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
check() { # $1 = description, $2 = expected (ok|fail), rest = heir-tree input args
  local desc=$1 want=$2; shift 2
  $T input --plan "$W/plan.json" --out "$W/in.json" "$@" >/dev/null
  if node "$W/generate_witness.js" "$W/main.wasm" "$W/in.json" "$W/w.wtns" >/dev/null 2>&1; then got=ok; else got=fail; fi
  if [ "$got" = "$want" ]; then echo "ok    $desc ($got)"; else echo "ERROR $desc: expected $want, got $got"; fail=1; fi
}
check "heir 0 with own recipient"                   ok    --heir 0
check "heir 1 with own recipient"                   ok    --heir 1
check "leaked secret, attacker recipient"           fail  --heir 0 --recipient $ATTACKER
check "heir 0 secret, heir 1 recipient"             fail  --heir 0 --recipient $C1
check "tampered root"                               fail  --heir 0 --tamper root
check "tampered share (bps)"                        fail  --heir 0 --tamper bps
check "tampered nullifier"                          fail  --heir 0 --tamper nullifier
check "tampered recipient_hash"                     fail  --heir 0 --tamper recipient_hash
exit $fail
