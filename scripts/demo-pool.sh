#!/usr/bin/env bash
# Shielded pool on testnet, end to end. Spends testnet XLM only.
#   plan A: heirs 1 (110 TUSDC) and 2 (100); plan B: heir 3 (10); plan C: heir 4 (10), stays active.
#   1. checks the asset issuer has no clawback; deploys note_verifier, exit_verifier and pool with Caatinga
#   2. makes the compliance account a 2-of-3 multisig
#   3. each heir generates a spend key; the owner deposits notes (no amount or plan recorded by the pool)
#   4. Trigger cycle for A and B; anyone marks them released in the pool
#   5. heir 1 withdraws a note to a fresh account through the keeper (no XLM, no signature)
#   6. a tampered proof is sent to the ledger and rejected there; a replay is refused
#   7. the owner of plan C takes a note back (exit)
#   8. court order: plan B frozen (heir 3 refused), then clawback of its note to the court account
# Contract IDs come from caatinga.artifacts.json. Secrets and kits stay in .demo/ (git-ignored).
# usage: PLAN_A=<next Registry id> scripts/demo-pool.sh
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
PLAN_A=${PLAN_A:?set PLAN_A (next Registry id)}
OWNER=${OWNER:-heranca-titular}; ISSUER=${ISSUER:-heranca-emissor}; KEEPER_ID=${KEEPER_ID:-heranca-keeper}
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
C1=heranca-compliance; C2=heranca-compliance-2; C3=heranca-compliance-3
TS=$(date +%Y%m%d%H%M%S)
R1=heranca-pool-r1-$TS; COURT=heranca-juizo-$TS
INACTIVITY=20; GRACE=20; WINDOW=120
PORT=${PORT:-8791}; API=http://127.0.0.1:$PORT
DEMO=.demo/pool$TS; mkdir -p "$DEMO"
T=tools/pool/target/release/pool-tool
SNARKJS=${SNARKJS:-$HOME/.caatinga/zk-tools/snarkjs-0.7.5/node_modules/.bin/snarkjs}
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; }
read_() { local m=$1; shift; npx ctg read "$m" --source $OWNER $NET --no-resolve-aliases -- "$@" 2>&1 | quiet | tail -1; }
txhash() { grep -oE "[0-9a-f]{64}" | tail -1; }
retval() { grep -E "^ℹ" | tail -1 | sed "s/^ℹ //"; } # ctg invoke prints the return value, not the tx hash
expect_fail() { local out; out=$(cat); echo "$out" | grep -E "Error\(Contract" | tail -1; echo "$out" | grep -q "Error(Contract, #$1)" && echo "→ rejected as expected (#$1)" || { echo "→ FAILED: expected #$1"; echo "$out" | tail -3; }; }
tusdc() { stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$1" 2>/dev/null | tr -d '"'; }
ASSET="TUSDC:$(addr $ISSUER)"
SAC=$(stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)
fund() { stellar keys generate "$1" --fund $NET 2>&1 | quiet; stellar tx new change-trust --source "$1" --line "$ASSET" $NET >/dev/null 2>&1; }

step "1. Asset check: the pool refuses issuers that can claw back"
scripts/pool-asset-check.sh "$(addr $ISSUER)" || exit 1

step "1. Build and deploy note_verifier, exit_verifier and pool (Caatinga)"
for c in note_verifier exit_verifier pool; do npx ctg build $c 2>&1 | quiet | tail -1; done
npx ctg deploy pool $NET --source $OWNER 2>&1 | quiet | grep -E "✔|✖|Deployed|contract|Error" | head -10
POOL=$(jq -r '.networks.testnet.contracts.pool.contractId' caatinga.artifacts.json)
echo "pool $POOL (from caatinga.artifacts.json)"

step "2. Compliance account: 2-of-3 multisig (separate from the admin)"
for k in $C1 $C2 $C3; do addr $k >/dev/null || stellar keys generate $k 2>&1 | quiet; done
curl -s "https://friendbot.stellar.org/?addr=$(addr $C1)" >/dev/null
stellar tx new set-options --source $C1 --signer "$(addr $C2)" --signer-weight 1 $NET 2>&1 | quiet | tail -1
stellar tx new set-options --source $C1 --signer "$(addr $C3)" --signer-weight 1 --med-threshold 2 --high-threshold 2 --low-threshold 1 $NET 2>&1 | quiet | tail -1
curl -s "https://horizon-testnet.stellar.org/accounts/$(addr $C1)" | jq -c '{thresholds, signers: [.signers[] | {weight}]}'
# Compliance calls: built once, signed by two of the three keys, then sent.
court() { # $1 = function, rest = args
  local fn=$1; shift
  stellar contract invoke --id $POOL --source $C1 $NET --build-only -- $fn "$@" 2>/dev/null \
    | stellar tx simulate --source-account $C1 $NET 2>$DEMO/court-sim.err \
    | stellar tx sign --sign-with-key $C1 $NET 2>/dev/null \
    | stellar tx sign --sign-with-key $C2 $NET 2>/dev/null \
    | stellar tx send $NET 2>&1 | quiet
  quiet < $DEMO/court-sim.err # simulation errors (e.g. #420) are printed here, not by send
}

step "3. Heirs generate their spend keys on their own devices (only pk goes to the owner)"
for h in 1 2 3 4; do $T keygen --out $DEMO/heir$h.key.json >/dev/null; done
pk() { jq -r .pk $DEMO/heir$1.key.json; }
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 3000000000 $NET >/dev/null 2>&1

CONFIG=$(jq -nc --arg asset "$SAC" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina $INACTIVITY --argjson gr $GRACE --argjson win $WINDOW \
  '{asset:$asset, destination:"Designated", guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr, challenge_secs:60, claim_window_secs:$win}')
create_and_deposit() { # $1 = expected plan id, $2 = heirs (pk:amount,...)
  local got; got=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tail -1 | grep -oE "[0-9]+$")
  [ "$got" = "$1" ] || { echo "Registry returned plan $got, expected $1"; exit 1; }
  $T notes --plan-id $1 --unit 10000000 --heirs "$2" --out $DEMO/notes$1.json >/dev/null
  $T deposits --notes $DEMO/notes$1.json > $DEMO/deposits$1.json
  for d in $(jq -r 'keys[]' $DEMO/deposits$1.json); do
    invoke pool.deposit $OWNER --from "$(addr $OWNER)" --denom "$d" --commitments "$(jq -c --arg d $d '.[$d]' $DEMO/deposits$1.json)" | retval | sed "s/^/  deposit plan $1, denom $d returned: /"
  done
}
PLAN_B=$((PLAN_A + 1)); PLAN_C=$((PLAN_A + 2))
step "3. Plan $PLAN_A: heir 1 110 TUSDC, heir 2 100; plan $PLAN_B: heir 3 10; plan $PLAN_C: heir 4 10"
create_and_deposit $PLAN_A "$(pk 1):110,$(pk 2):100"
create_and_deposit $PLAN_B "$(pk 3):10"
create_and_deposit $PLAN_C "$(pk 4):10"
$T kit --notes $DEMO/notes$PLAN_A.json --heir 0 --out $DEMO/kit1.json >/dev/null
$T kit --notes $DEMO/notes$PLAN_B.json --heir 0 --out $DEMO/kit3.json >/dev/null
$T kit --notes $DEMO/notes$PLAN_C.json --heir 0 --out $DEMO/kit4.json >/dev/null
echo "what a guardian sees of plan $PLAN_A in the Registry: config fields $(read_ registry.get_plan --plan_id $PLAN_A | sed 's/^ℹ //' | jq -c '.config | keys')"
echo "pool trees (notes, spent, root) per denomination:"
for d in 100000000 1000000000; do echo "  $d: $(read_ pool.note_tree --denom $d)"; done

step "4. Owner disappears; grace; guardians 2 of 3; execute plans $PLAN_A and $PLAN_B"
sleep $((INACTIVITY + 6))
for p in $PLAN_A $PLAN_B; do invoke trigger.start_grace $KEEPER_ID --plan_id $p | tail -1; done
for p in $PLAN_A $PLAN_B; do
  invoke trigger.confirm_death $G1 --plan_id $p --guardian "$(addr $G1)" | tail -1
  invoke trigger.confirm_death $G3 --plan_id $p --guardian "$(addr $G3)" | tail -1
done
sleep $((GRACE + 6))
for p in $PLAN_A $PLAN_B; do invoke trigger.execute $KEEPER_ID --plan_id $p | retval | sed "s/^/  execute $p returned: /"; done
step "4. Anyone marks them released in the pool (here the keeper)"
for p in $PLAN_A $PLAN_B; do invoke pool.mark_released $KEEPER_ID --plan_id $p | retval | sed "s/^/  mark_released $p returned: /"; done
invoke pool.mark_released $KEEPER_ID --plan_id $PLAN_C | expect_fail 407

sync_trees() { # rebuilds the local copy of the pool trees from the chain (values kept as decimal strings)
  local known; known=$(for p in $PLAN_A $PLAN_B $PLAN_C; do printf '"%s":"%s",' "$($T released-leaf --plan-id $p)" "$p"; done)
  read_ pool.note_leaves --denom 100000000 --from 0 --limit 100 > $DEMO/leaves_10.txt
  read_ pool.note_leaves --denom 1000000000 --from 0 --limit 100 > $DEMO/leaves_100.txt
  read_ pool.released_leaves > $DEMO/released_leaves.txt
  node -e '
    const fs = require("fs"); const nums = (f) => fs.readFileSync(f, "utf8").match(/\d+/g) ?? [];
    const [d, known] = [process.argv[1], JSON.parse("{" + process.argv[2].replace(/,$/, "") + "}")];
    fs.writeFileSync(d + "/tree.json", JSON.stringify({ "100000000": nums(d + "/leaves_10.txt"), "1000000000": nums(d + "/leaves_100.txt") }));
    fs.writeFileSync(d + "/released.json", JSON.stringify(nums(d + "/released_leaves.txt").map((l) => l === "0" ? "0" : (known[l] ?? "?"))));
  ' $DEMO "$known"
}
withdraw_proof() { # $1 = kit, $2 = key, $3 = note, $4 = recipient address, $5 = out dir
  mkdir -p $5
  $T withdraw-input --kit $1 --key $2 --note $3 --tree $DEMO/tree.json --released $DEMO/released.json --recipient $4 --out $5/input.json >/dev/null
  "$SNARKJS" groth16 fullprove $5/input.json .artifacts/zk/note_withdraw/main_js/main.wasm .artifacts/zk/note_withdraw/circuit_final.zkey $5/proof.json $5/public.json >/dev/null
  rm -f $5/input.json
}
exit_proof() { # $1 = kit, $2 = note, $3 = out dir
  mkdir -p $3
  $T exit-input --kit $1 --note $2 --tree $DEMO/tree.json --out $3/input.json >/dev/null
  "$SNARKJS" groth16 fullprove $3/input.json .artifacts/zk/note_exit/main_js/main.wasm .artifacts/zk/note_exit/circuit_final.zkey $3/proof.json $3/public.json >/dev/null
  rm -f $3/input.json
}

step "5. Heir 1 opens a fresh account and builds a proof for note 0 (100 TUSDC) to it"
fund $R1
sync_trees
echo "released slots (plan ids, 0 = frozen): $(cat $DEMO/released.json)"
withdraw_proof $DEMO/kit1.json $DEMO/heir1.key.json 0 "$(addr $R1)" $DEMO/w1
withdraw_proof $DEMO/kit1.json $DEMO/heir1.key.json 1 "$(addr $R1)" $DEMO/w1b
body() { jq -c --arg r "$(addr $R1)" '. + {recipient:$r}' <<<"$1"; }
W1=$(node scripts/pool-args.mjs $DEMO/w1 withdraw); W1BAD=$(node scripts/pool-args.mjs $DEMO/w1 withdraw --tamper-proof)

step "5. Local keeper with a sponsorship budget (0.5 XLM a day)"
(cd keeper && KEEPER_IDENTITY=$KEEPER_ID KEEPER_SPONSOR_DAILY_STROOPS=5000000 PORT=$PORT INTERVAL_MS=600000 DB_PATH=/tmp/pool-demo-$TS.db npm start >/tmp/pool-keeper-$TS.log 2>&1) &
KPID=$!; trap 'kill $KPID 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -s $API/sponsor >/dev/null 2>&1 && break; sleep 1; done
R1_XLM_BEFORE=$(curl -s https://horizon-testnet.stellar.org/accounts/$(addr $R1) | jq -r '.balances[] | select(.asset_type=="native") | .balance')
step "5. Tampered proof through the keeper: refused in simulation, no fee"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/pool/withdraw -H 'content-type: application/json' -d "$(body "$W1BAD")"
step "5. Valid proof through the keeper (no plan id in the request)"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/pool/withdraw -H 'content-type: application/json' -d "$(body "$W1")"
step "5. Replay of the same proof"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/pool/withdraw -H 'content-type: application/json' -d "$(body "$W1")"
echo "fresh account TUSDC: $(tusdc "$(addr $R1)") (expected 1000000000); XLM $R1_XLM_BEFORE -> $(curl -s https://horizon-testnet.stellar.org/accounts/$(addr $R1) | jq -r '.balances[] | select(.asset_type=="native") | .balance') (unchanged)"

step "6. Tampered proof sent to the ledger anyway: rejected on-chain by the pool"
w_args() { # $1 = pool-args JSON → send-forced argument list
  jq -c --arg r "$(addr $R1)" '[{address:$r},{type:"i128",value:.denom},{type:"u256",value:.note_root},{type:"u256",value:.released_root},{type:"u256",value:.nullifier},{proof:.proof}]' <<<"$1"
}
W1B=$(node scripts/pool-args.mjs $DEMO/w1b withdraw); W1BBAD=$(node scripts/pool-args.mjs $DEMO/w1b withdraw --tamper-proof)
SECRET=$(stellar keys secret $KEEPER_ID 2>/dev/null) node keeper/tools/send-forced.mjs $POOL withdraw "$(w_args "$W1B")" "$(w_args "$W1BBAD")"
step "6. The valid proof for note 1 (10 TUSDC), sent by a third party (heir 2's owner account is not needed)"
invoke pool.withdraw $KEEPER_ID --recipient "$(addr $R1)" --denom "$(jq -r .denom <<<"$W1B")" --note_root "$(jq -r .note_root <<<"$W1B")" \
  --released_root "$(jq -r .released_root <<<"$W1B")" --nullifier "$(jq -r .nullifier <<<"$W1B")" --proof "$(jq -c .proof <<<"$W1B")" | retval | sed 's/^/  withdraw returned: /'
invoke pool.withdraw $KEEPER_ID --recipient "$(addr $R1)" --denom "$(jq -r .denom <<<"$W1B")" --note_root "$(jq -r .note_root <<<"$W1B")" \
  --released_root "$(jq -r .released_root <<<"$W1B")" --nullifier "$(jq -r .nullifier <<<"$W1B")" --proof "$(jq -c .proof <<<"$W1B")" | expect_fail 412

step "7. Owner of plan $PLAN_C (still active) takes a note back"
exit_proof $DEMO/kit4.json 0 $DEMO/e4
E4=$(node scripts/pool-args.mjs $DEMO/e4 exit)
OWNER_BEFORE=$(tusdc "$(addr $OWNER)")
invoke pool.exit $OWNER --plan_id $PLAN_C --denom "$(jq -r .denom <<<"$E4")" --note_root "$(jq -r .note_root <<<"$E4")" \
  --nullifier "$(jq -r .nullifier <<<"$E4")" --proof "$(jq -c .proof <<<"$E4")" | retval | sed 's/^/  exit returned: /'
echo "owner TUSDC: $OWNER_BEFORE -> $(tusdc "$(addr $OWNER)") (expected +100000000)"

step "8. Court order on plan $PLAN_B: heir 3 builds a proof first, then compliance freezes the plan (2 of 3 sign)"
withdraw_proof $DEMO/kit3.json $DEMO/heir3.key.json 0 "$(addr $R1)" $DEMO/w3
W3=$(node scripts/pool-args.mjs $DEMO/w3 withdraw)
ORDER=$(printf 'court order, demo %s' "$TS" | sha256sum | cut -d' ' -f1)
court freeze_plan --plan_id $PLAN_B --order_hash $ORDER | txhash | sed 's/^/  freeze_plan: tx /'
echo "plan $PLAN_B frozen: $(read_ pool.frozen_plan --plan_id $PLAN_B)"
step "8. Heir 3's proof was built on a root that still had plan $PLAN_B: refused (#410)"
curl -s -w "  HTTP %{http_code}\n" -X POST $API/pool/withdraw -H 'content-type: application/json' -d "$(body "$W3")"
step "8. Clawback before the delay (#420), then after it, to the court account"
fund $COURT
exit_proof $DEMO/kit3.json 0 $DEMO/e3
E3=$(node scripts/pool-args.mjs $DEMO/e3 exit)
claw() { court clawback --plan_id $PLAN_B --denom "$(jq -r .denom <<<"$E3")" --note_root "$(jq -r .note_root <<<"$E3")" --nullifier "$(jq -r .nullifier <<<"$E3")" --proof "$(jq -c .proof <<<"$E3")" --to "$(addr $COURT)" --order_hash $ORDER; }
claw | expect_fail 420
sleep 125
claw | txhash | sed 's/^/  clawback: tx /'
echo "court account TUSDC: $(tusdc "$(addr $COURT)") (expected 100000000)"

step "Final state"
for d in 100000000 1000000000; do echo "  denom $d (notes, spent, root): $(read_ pool.note_tree --denom $d)"; done
echo "  pool TUSDC: $(tusdc $POOL)"
curl -s $API/sponsor; echo
curl -s $API/actions | jq -c '.[] | select(.action=="pool_withdraw_sponsored") | {status, tx_hash, fee}'
