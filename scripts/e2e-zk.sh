#!/usr/bin/env bash
# End-to-end demo of the ZK flow on testnet.
# Prerequisites: `ctg deploy` + `ctg wire` done; tools/heir-tree built.
# usage: PLAN_ID=<next Registry id> scripts/e2e-zk.sh
set -uo pipefail
cd "$(dirname "$0")/.."
export NO_COLOR=1
NET="--network testnet"
PLAN_ID=${PLAN_ID:?set PLAN_ID (next Registry id; the first plan is 1)}
OWNER=${OWNER:-heranca-titular}; ISSUER=${ISSUER:-heranca-emissor}
H1=${H1:-heranca-herdeiro1}
H2=${H2:-heranca-h2-$(date +%Y%m%d%H%M%S)}   # new account on every run: starts without a trustline
G1=heranca-guardiao1; G2=heranca-guardiao2; G3=heranca-guardiao3
KEEPER=${KEEPER:-heranca-keeper}    # any account: start_grace and execute need no permission
INACTIVITY=${INACTIVITY:-20}; GRACE=${GRACE:-20}   # seconds, demo only
DEMO=.demo/plan$PLAN_ID
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$\|^──" || true; }
addr() { stellar keys address "$1" 2>/dev/null; }
ensure_key() { addr "$1" >/dev/null || stellar keys generate "$1" --fund $NET 2>&1 | quiet; }
step() { printf "\n== %s\n" "$*"; }
# --no-resolve-aliases: Caatinga 3.14 treats numbers and C... IDs as identity
# aliases (friction log, items 8 and 9); G addresses are resolved here with addr().
invoke() { local m=$1 src=$2; shift 2; npx ctg invoke "$m" --source "$src" $NET --no-resolve-aliases -- "$@" 2>&1 | quiet; return "${PIPESTATUS[0]}"; }
expect_fail() { # $1 = expected code; stdin = invoke output
  local out; out=$(cat); echo "$out" | grep -E "✔|Error\(Contract" | tail -1
  echo "$out" | grep -q "Error(Contract, #$1)" && echo "→ rejected as expected (#$1)" || { echo "→ FAILED: expected #$1"; return 1; }
}

step "Accounts and TUSDC test asset"
for k in $OWNER $ISSUER $H1 $H2 $G1 $G2 $G3 $KEEPER; do ensure_key $k; done
ASSET="TUSDC:$(addr $ISSUER)"
for k in $OWNER $H1; do stellar tx new change-trust --source $k --line "$ASSET" $NET >/dev/null 2>&1; done
stellar tx new payment --source $ISSUER --destination "$(addr $OWNER)" --asset "$ASSET" --amount 10000000000 $NET >/dev/null 2>&1
SAC=$(stellar contract asset deploy --asset "$ASSET" --source $ISSUER $NET 2>/dev/null || stellar contract id asset --asset "$ASSET" $NET 2>/dev/null)
echo "SAC TUSDC: $SAC   heir 1: $H1   heir 2: $H2 (no trustline)"

step "Owner builds the tree off-chain: 60% to $H1, 40% to $H2 (each recipient goes into the leaf)"
rm -rf "$DEMO"; mkdir -p "$DEMO"   # proofs cached from another run are not valid for the new tree
tools/heir-tree/target/release/heir-tree plan --plan-id $PLAN_ID \
  --heirs "6000:$(addr $H1),4000:$(addr $H2)" --out $DEMO/plan.json
ROOT=$(jq -r .root $DEMO/plan.json)

step "Plan in the Registry: only the root goes on-chain; 3 guardians, threshold 2, inactivity ${INACTIVITY}s, grace ${GRACE}s"
CONFIG=$(jq -nc --arg asset "$SAC" --arg root "$ROOT" --arg g1 "$(addr $G1)" --arg g2 "$(addr $G2)" --arg g3 "$(addr $G3)" \
  --argjson ina "$INACTIVITY" --argjson gr "$GRACE" \
  '{asset:$asset, destination:{Heirs:$root}, guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:$ina, grace_secs:$gr, challenge_secs:60, claim_window_secs:86400}')
GOT=$(invoke registry.create_plan $OWNER --owner "$(addr $OWNER)" --config "$CONFIG" | tee /dev/stderr | tail -1 | grep -oE "[0-9]+$")
[ "$GOT" = "$PLAN_ID" ] || { echo "Registry returned plan $GOT, expected $PLAN_ID"; exit 1; }

step "Deposit 1,000 TUSDC into the Vault"
invoke vault.deposit $OWNER --plan_id $PLAN_ID --from "$(addr $OWNER)" --amount 10000000000

step "Grace before the deadline → TooEarly (#305)"
invoke trigger.start_grace $KEEPER --plan_id $PLAN_ID | expect_fail 305

step "Owner disappears: ${INACTIVITY}s without check-in. The keeper opens the grace period"
sleep $((INACTIVITY + 6))
invoke trigger.start_grace $KEEPER --plan_id $PLAN_ID

step "Guardians confirm the death (2 of 3)"
invoke trigger.confirm_death $G1 --plan_id $PLAN_ID --guardian "$(addr $G1)"
invoke trigger.execute $KEEPER --plan_id $PLAN_ID | expect_fail 305   # grace period still running
invoke trigger.confirm_death $G3 --plan_id $PLAN_ID --guardian "$(addr $G3)"

step "Grace period ends (${GRACE}s). The keeper executes: the Trigger releases the Vault"
sleep $((GRACE + 6))
invoke trigger.execute $KEEPER --plan_id $PLAN_ID
npx ctg read trigger.state $NET --source $OWNER --no-resolve-aliases -- --plan_id $PLAN_ID 2>&1 | quiet | tail -1

claim() { # $1 = heir index, $2 = recipient identity, $3 = who sends the tx, $4 = extra
  local dir=$DEMO/heir$1
  [ -f $dir/proof.json ] || PLAN=$DEMO/plan.json scripts/prove-heir.sh "$1" "$2" "$dir" >/dev/null
  local args; args=$(node scripts/claim-args.mjs $dir ${4:-})
  invoke vault.claim_zk "$3" --plan_id $PLAN_ID --recipient "$(addr $2)" \
    --bps "$(jq -r .bps <<<"$args")" --nullifier "$(jq -r .nullifier <<<"$args")" \
    --proof "$(jq -c .proof <<<"$args")"
}

step "Leaked secret (e.g. a will made public in probate): the attacker tries to generate a proof for themself"
ATTACKER=${ATTACKER:-heranca-atacante}; ensure_key $ATTACKER
if PLAN=$DEMO/plan.json scripts/prove-heir.sh 0 $ATTACKER $DEMO/atacante >/dev/null 2>&1; then
  echo "→ FAILED: generated a proof for the attacker"
else
  echo "→ impossible: with another recipient the leaf is not in the tree, and no witness exists"
fi

step "Tampered proof (point C swapped) → InvalidProof (#110)"
claim 0 $H1 $H2 --tamper-proof | expect_fail 110
step "Heir 1 claims 60%; the tx is sent by a third party ($H2), the recipient is bound to the proof"
claim 0 $H1 $H2
step "Replay of the same proof → NullifierUsed (#109)"
claim 0 $H1 $H2 | expect_fail 109
step "Heir 2 without a trustline → the SAC rejects (#13) and nothing is written"
claim 1 $H2 $H2 | expect_fail 13
step "Heir 2 creates the trustline and claims 40%"
stellar tx new change-trust --source $H2 --line "$ASSET" $NET >/dev/null 2>&1
claim 1 $H2 $H2

step "Final state"
npx ctg read vault.plan_state $NET --source $OWNER --no-resolve-aliases -- --plan_id $PLAN_ID 2>&1 | quiet | tail -1
for h in $H1 $H2; do echo "$h: $(stellar contract invoke --id $SAC $NET --source $OWNER --send=no -- balance --id "$(addr $h)" 2>/dev/null) stroops of TUSDC"; done
