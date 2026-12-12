#!/usr/bin/env bash
# Automated test of the shielded pool circuits: the witness only exists for
# valid inputs. Invalid cases (wrong spend key, plan not released or frozen,
# tampered public signals) must fail at witness generation, before any proof.
# The recipient is not checked here: it is a free public input that the pool
# contract computes from the payee and the proof binds (see contracts/pool tests).
# Prerequisites: `ctg zk build note_withdraw` and `ctg zk build note_exit`, and
# tools/pool built (cargo build --release in tools/pool).
set -uo pipefail
cd "$(dirname "$0")/.."
T=tools/pool/target/release/pool-tool
# Preflight. Without the witness generators and the tool, every "must fail" case would
# fail for the wrong reason and print `ok`. Refuse to run instead of passing vacuously.
missing=0
[ -x "$T" ] || { echo "MISSING $T (cargo build --release --manifest-path tools/pool/Cargo.toml)"; missing=1; }
for c in note_withdraw note_exit; do
  for f in generate_witness.js main.wasm; do
    [ -f ".artifacts/zk/$c/main_js/$f" ] || { echo "MISSING .artifacts/zk/$c/main_js/$f (npm run setup)"; missing=1; }
  done
done
[ "$missing" = 0 ] || { echo "ERROR: prerequisites missing, no case was run"; exit 2; }
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
for c in note_withdraw note_exit; do
  mkdir -p "$W/$c"; cp -r .artifacts/zk/$c/main_js/. "$W/$c/"
  echo '{"type":"commonjs"}' > "$W/$c/package.json"   # friction log #3
done
TO=CBRTX7AUVEFDVW6WHUYME6TMSMX5UWAJPSYL5VS556ZLBLOV3GWLWQ37
PK_A=$($T keygen --out "$W/a.json" | cut -d' ' -f2)
PK_B=$($T keygen --out "$W/b.json" | cut -d' ' -f2)
$T keygen --out "$W/thief.json" >/dev/null
THIEF_SK=$(node -e 'console.log(require(process.argv[1]).sk)' "$W/thief.json")
$T notes --plan-id 7 --unit 10000000 --heirs "$PK_A:110,$PK_B:100" --out "$W/notes7.json" >/dev/null
$T notes --plan-id 8 --unit 10000000 --heirs "$PK_B:10" --out "$W/notes8.json" >/dev/null
$T deposits --notes "$W/notes7.json" --tree "$W/tree.json" >/dev/null
$T deposits --notes "$W/notes8.json" --tree "$W/tree.json" >/dev/null
$T kit --notes "$W/notes7.json" --heir 0 --out "$W/kitA.json" >/dev/null
$T kit --notes "$W/notes8.json" --heir 0 --out "$W/kitB8.json" >/dev/null
echo '["7","8"]' > "$W/released.json"      # plans 7 and 8 released
echo '["8"]'     > "$W/only8.json"         # plan 7 not released
echo '["0","8"]' > "$W/frozen7.json"       # plan 7 released, then frozen
fail=0; ran=0
run() { # $1 = circuit, $2 = description, $3 = expected (ok|fail), rest = pool-tool args
  local c=$1 desc=$2 want=$3; shift 3
  # A case only counts if the input was built. If the tool itself failed, the circuit
  # was never exercised, so that is an error whatever the expectation.
  if ! $T "$@" --out "$W/in.json" >/dev/null 2>&1; then
    echo "ERROR $c: $desc: input generation failed, circuit not exercised"; fail=1; ran=$((ran+1)); return
  fi
  if node "$W/$c/generate_witness.js" "$W/$c/main.wasm" "$W/in.json" "$W/w.wtns" >/dev/null 2>&1 && [ -s "$W/w.wtns" ]; then got=ok; else got=fail; fi
  rm -f "$W/w.wtns"
  ran=$((ran+1))
  if [ "$got" = "$want" ]; then echo "ok    $c: $desc ($got)"; else echo "ERROR $c: $desc: expected $want, got $got"; fail=1; fi
}
WD=(withdraw-input --kit "$W/kitA.json" --key "$W/a.json" --tree "$W/tree.json" --recipient $TO)
run note_withdraw "heir A, note 0 (100), plan released"         ok   "${WD[@]}" --note 0 --released "$W/released.json"
run note_withdraw "heir A, note 1 (10), plan released"          ok   "${WD[@]}" --note 1 --released "$W/released.json"
run note_withdraw "leaked kit, thief's spend key"               fail "${WD[@]}" --note 0 --released "$W/released.json" --sk-override "$THIEF_SK"
run note_withdraw "heir B's key on heir A's note"               fail withdraw-input --kit "$W/kitA.json" --key "$W/b.json" --tree "$W/tree.json" --recipient $TO --note 0 --released "$W/released.json"
run note_withdraw "plan not released"                           fail "${WD[@]}" --note 0 --released "$W/only8.json"
run note_withdraw "plan frozen after release"                   fail "${WD[@]}" --note 0 --released "$W/frozen7.json"
run note_withdraw "claims another released plan (8)"            fail "${WD[@]}" --note 0 --released "$W/released.json" --plan-override 8
run note_withdraw "tampered denom"                              fail "${WD[@]}" --note 0 --released "$W/released.json" --tamper denom
run note_withdraw "tampered nullifier"                          fail "${WD[@]}" --note 0 --released "$W/released.json" --tamper nullifier
run note_withdraw "tampered note_root"                          fail "${WD[@]}" --note 0 --released "$W/released.json" --tamper note_root
run note_withdraw "tampered released_root"                      fail "${WD[@]}" --note 0 --released "$W/released.json" --tamper released_root
run note_withdraw "other plan's heir, own note, plan 8"         ok   withdraw-input --kit "$W/kitB8.json" --key "$W/b.json" --tree "$W/tree.json" --recipient $TO --note 0 --released "$W/released.json"
EX=(exit-input --kit "$W/kitA.json" --tree "$W/tree.json")
run note_exit     "note 0 of plan 7"                            ok   "${EX[@]}" --note 0
run note_exit     "tampered plan_id"                            fail "${EX[@]}" --note 0 --tamper plan_id
run note_exit     "tampered denom"                              fail "${EX[@]}" --note 0 --tamper denom
run note_exit     "tampered nullifier"                          fail "${EX[@]}" --note 0 --tamper nullifier
run note_exit     "tampered note_root"                          fail "${EX[@]}" --note 0 --tamper note_root
echo "$ran cases run"
[ "$ran" -ge 17 ] || { echo "ERROR: expected at least 17 cases"; fail=1; }
exit $fail
