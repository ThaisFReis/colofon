#!/usr/bin/env bash
# Shows that a contract admin that is a classic Stellar account with a 2-of-3 signer
# threshold cannot call `upgrade` with one signature, and can with two.
#
# It does NOT touch the real Colofon contracts or the `heranca-titular` identity. It deploys
# one throwaway verifier on testnet whose admin is a new multisig account, then tries to
# upgrade it. Friendbot funds every throwaway account; the only spend is the fees of a few
# testnet transactions. The identities are removed from the local Stellar config at the end.
#
#   scripts/prove-multisig-admin.sh
#
# Evidence is written to docs/evidence/multisig-admin-<timestamp>.txt.
set -uo pipefail
cd "$(dirname "$0")/.."
export LC_NUMERIC=C
NET=testnet
STAMP=$(date +%Y%m%d-%H%M%S)
EVIDENCE="docs/evidence/multisig-admin-$STAMP.txt"
TMP=$(mktemp -d)
P="msig-$STAMP"
IDS=("$P-admin" "$P-s1" "$P-s2" "$P-s3" "$P-payer" "$P-outsider")
WASM="${VERIFIER_WASM:-contracts/verifier/target/wasm32v1-none/release/verifier.wasm}"
OTHER="${OTHER_WASM:-contracts/registry/target/wasm32v1-none/release/registry.wasm}"
for f in "$WASM" "$OTHER"; do [ -f "$f" ] || { echo "missing $f (set VERIFIER_WASM / OTHER_WASM)"; exit 1; }; done

cleanup() { for i in "${IDS[@]}"; do stellar keys rm "$i" --force >/dev/null 2>&1 || true; done; rm -rf "$TMP"; }
trap cleanup EXIT
quiet() { grep -v "Pin Stellar\|newer than\|local config\|config migrate\|^\s*$" || true; }
step() { printf "\n== [%s] %s\n" "$(date +%H:%M:%S)" "$*"; }
RESULTS=()
record() { RESULTS+=("$1|$2|$3"); printf "   -> %s: %s (%s)\n" "$1" "$2" "$3"; }
addr() { stellar keys address "$P-$1" 2>/dev/null; }

# Builds an `upgrade` transaction whose source (and so the contract's admin auth) is the multisig account.
build_upgrade() { # $1 = new wasm hash, $2 = output file
  stellar contract invoke --id "$CID" --source-account "$ADMIN" --network $NET --build-only \
    -- upgrade --new_wasm_hash "$1" 2>/dev/null \
    | stellar tx simulate --source-account "$ADMIN" --network $NET 2>/dev/null > "$2"
  [ -s "$2" ] || echo "(could not build the transaction)"
}
sign() { stellar tx sign --sign-with-key "$P-$1" --network $NET < "$2" 2>/dev/null > "$2.next" && mv "$2.next" "$2"; }
send() { stellar tx send --network $NET < "$1" 2>&1 | quiet; }
# A rejection only counts when the network refused for an authorization reason; a malformed or unbuilt
# transaction would also leave the code unchanged and prove nothing.
auth_refusal() { echo "$1" | grep -qiE "BadAuth|bad_auth|BadAuthExtra|InsufficientWeight|threshold"; }
live_hash() { stellar contract fetch --id "$CID" --network $NET --out-file "$TMP/live.wasm" >/dev/null 2>&1; sha256sum "$TMP/live.wasm" | cut -d' ' -f1; }

{
echo "Multisig contract admin check, $(date -u +%FT%TZ), network $NET, $(stellar --version | head -1)"

step "Create and fund throwaway accounts (friendbot)"
for i in "${IDS[@]}"; do stellar keys generate "$i" --fund --network $NET >/dev/null 2>&1; done
ADMIN=$(addr admin)
echo "admin account: $ADMIN"
for s in s1 s2 s3 outsider; do echo "$s: $(addr $s)"; done

step "Deploy a throwaway verifier whose admin is that account (a classic account, as in caatinga.config.ts)"
OLD_HASH=$(sha256sum "$WASM" | cut -d' ' -f1)
CID=$(stellar contract deploy --wasm "$WASM" --source "$P-payer" --network $NET -- --admin "$ADMIN" 2>/dev/null | tail -1)
echo "contract: $CID"
echo "deployed code sha256: $OLD_HASH"
[ "$(live_hash)" = "$OLD_HASH" ] && record deploy PASS "live code matches the deployed file" || record deploy FAIL "unexpected code hash"

step "Upload the code the admin will try to upgrade to"
NEW_HASH=$(stellar contract upload --wasm "$OTHER" --source "$P-payer" --network $NET 2>/dev/null | tail -1)
NEW_SHA=$(sha256sum "$OTHER" | cut -d' ' -f1)
echo "new code: hash $NEW_HASH, sha256 $NEW_SHA"

step "Make the admin a 2-of-3 multisig: add three signers while the master key still works, then zero the master"
for s in s1 s2 s3; do
  stellar tx new set-options --source "$P-admin" --network $NET --signer "$(addr $s)" --signer-weight 1 >/dev/null 2>&1 \
    && echo "added signer $s" || echo "FAILED to add $s"
done
stellar tx new set-options --source "$P-admin" --network $NET --master-weight 0 \
  --low-threshold 1 --med-threshold 2 --high-threshold 2 >/dev/null 2>&1 && echo "master weight 0, thresholds low 1 / medium 2 / high 2" || echo "FAILED to set thresholds"
curl -s "https://horizon-testnet.stellar.org/accounts/$ADMIN" | jq -c '{thresholds, signers: [.signers[] | {weight, type}]}'

step "T1: the old master key alone (weight 0) tries to upgrade"
build_upgrade "$NEW_HASH" "$TMP/t1.xdr"; sign admin "$TMP/t1.xdr"
OUT=$(send "$TMP/t1.xdr"); echo "$OUT" | tail -3
if [ "$(live_hash)" = "$OLD_HASH" ] && auth_refusal "$OUT"; then record T1-master REJECTED "refused for authorization, code unchanged"; else record T1-master "NOT PROVEN" "see output above"; fi

step "T2: an outsider (not a signer) tries to upgrade"
build_upgrade "$NEW_HASH" "$TMP/t2.xdr"; sign outsider "$TMP/t2.xdr"; sign outsider "$TMP/t2.xdr"
OUT=$(send "$TMP/t2.xdr"); echo "$OUT" | tail -3
if [ "$(live_hash)" = "$OLD_HASH" ] && auth_refusal "$OUT"; then record T2-outsider REJECTED "refused for authorization, code unchanged"; else record T2-outsider "NOT PROVEN" "see output above"; fi

step "T3: one signer (s1, weight 1 of the 2 needed) tries to upgrade"
build_upgrade "$NEW_HASH" "$TMP/t3.xdr"; sign s1 "$TMP/t3.xdr"
OUT=$(send "$TMP/t3.xdr"); echo "$OUT" | grep -iE "error|BadAuth|threshold|weight|Transaction hash" | head -4
if [ "$(live_hash)" = "$OLD_HASH" ] && auth_refusal "$OUT"; then record T3-one-signer REJECTED "refused for authorization, code unchanged"; else record T3-one-signer "NOT PROVEN" "see output above"; fi

step "T4: two signers (s1 and s3, weight 2) upgrade"
build_upgrade "$NEW_HASH" "$TMP/t4.xdr"; sign s1 "$TMP/t4.xdr"; sign s3 "$TMP/t4.xdr"
OUT=$(send "$TMP/t4.xdr"); echo "$OUT" | grep -iE "Transaction hash|expert|error" | head -3
[ "$(live_hash)" = "$NEW_SHA" ] && record T4-two-signers ACCEPTED "code now matches the new file" || record T4-two-signers "NOT ACCEPTED" "code unchanged"

step "Summary"
printf "%-16s | %-12s | %s\n" Check Result Detail
for r in "${RESULTS[@]}"; do IFS='|' read -r a b c <<<"$r"; printf "%-16s | %-12s | %s\n" "$a" "$b" "$c"; done
echo; echo "Contract $CID is throwaway testnet state; nothing from the real deployment was used."
} 2>&1 | tee "$EVIDENCE"
