#!/usr/bin/env bash
# Cascade upgrade test: what happens while the contracts of a graph run different versions
# of a shared type, and how long does that last?
#
# docs/composability-risks.md says that when `heranca-types` changes, the contracts must be
# upgraded "in the same window". This measures that window and the data risk behind it. It
# patches COPIES of the contract sources (the repository is never edited), builds v2 WASM,
# deploys the v1 graph to a throwaway project on testnet, creates a real plan, and probes the
# cross-contract reads once per second while `ctg upgrade` runs on each contract.
#
#   Variant A, wire format: the Registry returns `Plan` with an extra field (`schema`) but keeps
#     storing the old shape, so nothing stored changes. Upgrade order Registry -> Trigger -> Vault,
#     then Vault -> Trigger -> Registry. Measures the window in which consumers cannot decode.
#   Variant B, stored data: `PlanConfig` gets a new `Option<u32>` field. The plan created under v1
#     is already stored without it. Checks whether old plans survive, whether new plans work, and
#     whether a roll-back to v1 can still read a plan written by v2.
#
# Probes (simulated, no transaction): registry.get_plan, trigger.start_grace, vault.bump. A probe is
# OK when it returns or fails with a clean contract error (`Error(Contract, #n)`); anything else
# (for example a failure to decode the plan) is FAIL.
#
# Cost: about 0.05 XLM of testnet fees (two small graphs and a handful of upgrades). Building the
# patched WASM takes a few minutes the first time (it uses a throwaway target directory).
#
# Usage:  scripts/stress-cascade.sh
#         ONLY=A or ONLY=B       one variant (each deploys its own graph)
#         SETUP_ONLY=1           copy the sources, apply and compile-check the patches, stop
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
export NO_COLOR=1
OWNER=${OWNER:-heranca-titular}
NETWORK=testnet
WASM_REL=target/wasm32v1-none/release
STAMP=$(date +%Y%m%d-%H%M%S)
EVIDENCE=${EVIDENCE:-$ROOT/docs/evidence/stress-cascade-$STAMP.txt}
mkdir -p "$(dirname "$EVIDENCE")"
exec > >(tee "$EVIDENCE") 2>&1
. scripts/stress/lib.sh
WORK=${WORK:-$(mktemp -d "${TMPDIR:-/tmp}/caatinga-cascade.XXXXXX")}
export CARGO_TARGET_DIR=$WORK/target
FLAGS="--network $NETWORK --source $OWNER --no-generate --no-sync-env"

addr() { stellar keys address "$1" 2>/dev/null; }

# ---------------------------------------------------------------- patches (variants A and B)

make_sources() { # $1 = variant name; copies the sources and patches them
  local dir=$WORK/src/$1
  mkdir -p "$dir"
  tar --exclude=target --exclude=test_snapshots -cf - contracts/types contracts/registry contracts/trigger contracts/vault | tar -xf - -C "$dir"
  python3 - "$dir" "$1" <<'PY'
import sys
d, variant = sys.argv[1], sys.argv[2]
def edit(path, pairs):
    s = open(path).read()
    for old, new in pairs:
        assert old in s, f"patch target not found in {path}: {old[:50]!r}"
        s = s.replace(old, new)
    open(path, "w").write(s)
if variant == "A":
    edit(f"{d}/contracts/types/src/lib.rs", [(
        "pub struct Plan {\n    pub owner: Address,\n    pub config: PlanConfig,\n}",
        "pub struct Plan {\n    pub owner: Address,\n    pub config: PlanConfig,\n    pub schema: u32,\n}")])
    edit(f"{d}/contracts/registry/src/lib.rs", [
        ("#[derive(Clone)]\n#[contracttype]\npub enum DataKey {",
         "#[derive(Clone)]\n#[contracttype]\npub struct StoredPlan {\n    pub owner: Address,\n    pub config: PlanConfig,\n}\n\n#[derive(Clone)]\n#[contracttype]\npub enum DataKey {"),
        ("let plan = env.storage().persistent().get(&key).ok_or(RegistryError::PlanNotFound)?;",
         "let stored: StoredPlan = env.storage().persistent().get(&key).ok_or(RegistryError::PlanNotFound)?;"),
        ("        Ok(plan)\n    }\n\n    /// Renews the TTL of the plan, the instance and the code.",
         "        Ok(Plan { owner: stored.owner, config: stored.config, schema: 2 })\n    }\n\n    /// Renews the TTL of the plan, the instance and the code."),
        ("env.storage().persistent().set(&key, plan);",
         "env.storage().persistent().set(&key, &StoredPlan { owner: plan.owner.clone(), config: plan.config.clone() });"),
        ("&Plan { owner: owner.clone(), config }", "&Plan { owner: owner.clone(), config, schema: 2 }"),
        ("&Plan { owner: plan.owner, config }", "&Plan { owner: plan.owner, config, schema: 2 }"),
    ])
else:
    edit(f"{d}/contracts/types/src/lib.rs", [(
        "    pub claim_window_secs: u64,\n}",
        "    pub claim_window_secs: u64,\n    /// Added in v2.\n    pub memo: Option<u32>,\n}")])
PY
}

build_variant() { # $1 = variant
  local out=$WORK/wasm/$1 c t=$(now)
  mkdir -p "$out"
  for c in registry trigger vault; do
    stellar contract build --manifest-path "$WORK/src/$1/contracts/$c/Cargo.toml" --out-dir "$out" 2>&1 | tail -2 | sed "s/^/     build $1 $c | /"
    [ -f "$out/$c.wasm" ] || { echo "build of $c ($1) failed"; return 1; }
  done
  note "variant $1 built in $(elapsed $t)s: $(cd "$out" && sha256sum registry.wasm trigger.wasm vault.wasm | cut -c1-12 | tr '\n' ' ')"
}

# ---------------------------------------------------------------- probes

probe_one() { # contract id, function, plan id -> OK | CE | FAIL (message saved for the report)
  local out rc
  out=$(stellar contract invoke --id "$1" --source-account "$OWNER" --network $NETWORK --send=no -- "$2" --plan_id "$3" 2>&1); rc=$?
  if [ $rc -eq 0 ]; then echo OK
  elif grep -q "Error(Contract, #" <<<"$out"; then echo CE
  else echo FAIL; grep -v "^$\|Pin Stellar\|newer than\|local config\|config migrate" <<<"$out" | grep -m1 -i "error" | cut -c1-160 > "$WORK/err.$2.$3"
  fi
}
probe_all() { # plan id -> "R T V"
  local p=$1 reg trg vlt
  probe_one "$REG" get_plan "$p" >"$WORK/p.r" & probe_one "$TRG" start_grace "$p" >"$WORK/p.t" & probe_one "$VLT" bump "$p" >"$WORK/p.v" &
  wait; echo "$(cat "$WORK/p.r") $(cat "$WORK/p.t") $(cat "$WORK/p.v")"
}
probe_loop() { # plan id, output file; runs until $WORK/stop exists
  while [ ! -e "$WORK/stop" ]; do echo "$(now) $(probe_all "$1")" >> "$2"; done
}
start_loop() { rm -f "$WORK/stop" "$WORK/timeline"; probe_loop "$1" "$WORK/timeline" & LOOP_PID=$!; }
stop_loop() { touch "$WORK/stop"; wait $LOOP_PID 2>/dev/null; }

show_timeline() { # $1 = t0 (epoch), prints transitions and the failing span
  LC_ALL=C awk -v t0="$1" '{ s=$2" "$3" "$4; t=$1-t0
      if (s!=prev) { printf "     t+%5.1fs  registry=%-4s trigger=%-4s vault=%-4s\n", t, $2, $3, $4; prev=s }
      if (s ~ /FAIL/) { if (!ff) ff=t; lf=t; nf++ } n++ }
    END { if (nf) printf "     samples: %d, failing: %d, first failure t+%.1fs, last failure t+%.1fs (span %.1fs)\n", n, nf, ff, lf, lf-ff;
          else printf "     samples: %d, no failing sample\n", n }' "$WORK/timeline"
  LC_ALL=C awk 'NR==1{a=$1} END{printf "     mean sample period %.1fs\n", ($1-a)/(NR>1?NR-1:1)}' "$WORK/timeline"
  for f in "$WORK"/err.*; do [ -e "$f" ] && printf "     failure message (%s): %s\n" "${f##*/err.}" "$(cat "$f")"; done
  rm -f "$WORK"/err.*
}

# ---------------------------------------------------------------- deployment and upgrades

deploy_graph() {
  jq '.networks.testnet.contracts = {}' "$ROOT/caatinga.artifacts.json" > "$WORK/caatinga.artifacts.json"
  ctg deploy $FLAGS | tail -2 | sed 's/^/     | /'
  [ "$(count_deployed)" = 4 ] || { echo "deploy incomplete"; return 1; }
  REG=$(contract_id registry); TRG=$(contract_id trigger); VLT=$(contract_id vault)
  for c in registry trigger vault; do H1[$c]=$(wasm_hash $c); done
}

create_plan() { # $1 = extra JSON object merged into the config (e.g. '{"memo":7}') -> prints the plan id
  local asset cfg out
  asset=$(stellar contract id asset --asset "TUSDC:$(addr heranca-emissor)" --network $NETWORK 2>/dev/null)
  cfg=$(jq -nc --arg asset "$asset" --arg g1 "$(addr heranca-guardiao1)" --arg g2 "$(addr heranca-guardiao2)" --arg g3 "$(addr heranca-guardiao3)" \
    '{asset:$asset, destination:"Designated", guardians:[$g1,$g2,$g3], threshold:2, inactivity_secs:100000, grace_secs:100000, challenge_secs:100000, claim_window_secs:86400}')
  [ -n "$1" ] && cfg=$(jq -c --argjson extra "$1" ". + \$extra" <<<"$cfg")
  out=$(ctg invoke registry.create_plan --source $OWNER --network $NETWORK --no-resolve-aliases -- --owner "$(addr $OWNER)" --config "$cfg")
  echo "$out" | tail -4 | sed 's/^/     | /' >&2
  echo "$out" | tail -1 | grep -oE "[0-9]+$"
}

upgrade_to() { # $1 = variant dir name (v1, A, B), $2 = contract; swaps the WASM file and runs ctg upgrade
  local v=$1 c=$2 dest="$WORK/contracts/$2/$WASM_REL/$2.wasm" t=$(now) out
  cp "$WORK/wasm/$v/$c.wasm" "$dest"
  if [ "$v" = v1 ]; then out=$(ctg upgrade "$c" --network $NETWORK --source $OWNER --no-build --expected-hash "${H1[$c]}")
  else out=$(ctg upgrade "$c" --network $NETWORK --source $OWNER --no-build); fi
  echo "$out" | grep -i "hash\|error\|code:" | head -3 | sed "s/^/     upgrade $c -> $v | /"
  printf "     %s upgraded to %s at t+%.1fs (took %ss)\n" "$c" "$v" "$(LC_ALL=C awk -v a="$T0" -v b="$(now)" 'BEGIN{print b-a}')" "$(elapsed $t)"
}

rollback_all() { # restores v1 on all three contracts
  local c
  for c in "$@"; do upgrade_to v1 "$c"; done
}

# ---------------------------------------------------------------- run

declare -A H1
step "Environment"
check_tools
for g in heranca-guardiao1 heranca-guardiao2 heranca-guardiao3 heranca-emissor; do addr $g >/dev/null || { echo "identity $g not found"; exit 1; }; done
note "Caatinga $(npx ctg --version 2>/dev/null | tail -1), Stellar CLI $(stellar --version | head -1 | cut -c1-14), identity $OWNER"
note "Scratch project: $WORK"
prepare_work
cp caatinga.config.ts "$WORK/"
python3 - "$WORK" <<'PY'
import re, sys
p = f"{sys.argv[1]}/caatinga.config.ts"
s = open(p).read()
open(p, "w").write(re.sub(r"\n  frontend: \{.*?\n  \},", "", s, flags=re.S))
PY
mkdir -p "$WORK/wasm/v1"
for c in verifier registry trigger vault; do cp "contracts/$c/$WASM_REL/$c.wasm" "$WORK/wasm/v1/"; done

VARIANTS=${ONLY:-AB}
for v in $(echo "$VARIANTS" | grep -o .); do
  step "Build variant $v (patched copy of the sources)"
  make_sources "$v" && build_variant "$v" || { record "build-$v" FAIL "could not build the patched contracts"; VARIANTS=${VARIANTS/$v/}; }
done
[ "${SETUP_ONLY:-0}" = 1 ] && { note "SETUP_ONLY=1: patches applied and built; stopping."; exit 0; }

step "Deploy the v1 graph and create a plan"
deploy_graph || exit 1
PLAN1=$(create_plan "")
[ -n "$PLAN1" ] && record C-plan1 PASS "plan $PLAN1 created under v1" || { record C-plan1 FAIL "could not create a plan"; summary; exit 1; }
base=$(probe_all "$PLAN1"); note "baseline probes (registry trigger vault): $base"
[ "$base" = "OK CE CE" ] || [ "$base" = "OK OK OK" ] || [ "$base" = "OK CE OK" ] || [ "$base" = "OK OK CE" ] \
  && record C-baseline PASS "all three probes healthy on v1 ($base)" || record C-baseline FAIL "baseline probes: $base"

if echo "$VARIANTS" | grep -q A; then
  for order in "registry trigger vault" "vault trigger registry"; do
    step "Variant A, upgrade order: $order"
    T0=$(now); start_loop "$PLAN1"; sleep 4
    for c in $order; do upgrade_to A "$c"; done
    sleep 4; stop_loop
    show_timeline "$T0"
    span=$(LC_ALL=C awk -v t0="$T0" '$2 ~ /FAIL/ || $3 ~ /FAIL/ || $4 ~ /FAIL/ {if(!f)f=$1; l=$1} END{ if(f) printf "%.1f", l-f; else print "none"}' "$WORK/timeline")
    [ "$span" = none ] && record "A-${order%% *}-first" OBSERVED "no failing probe while versions were mixed" || record "A-${order%% *}-first" OBSERVED "consumers could not decode for about ${span}s (+ one sample period)"
    after=$(probe_all "$PLAN1"); [[ "$after" != *FAIL* ]] && record "A-${order%% *}-done" PASS "all probes healthy once all three are on v2 ($after)" || record "A-${order%% *}-done" FAIL "probes after the full cascade: $after"
    note "rolling back to v1 with --expected-hash"
    T0=$(now); rollback_all $order
    after=$(probe_all "$PLAN1"); [[ "$after" != *FAIL* ]] && record "A-${order%% *}-back" PASS "healthy after rolling back to v1 ($after)" || record "A-${order%% *}-back" FAIL "probes after the roll-back: $after"
  done
fi

if echo "$VARIANTS" | grep -q B; then
  step "Variant B, stored data: a new field in PlanConfig (order registry, trigger, vault)"
  note "plan $PLAN1 is stored without the new field"
  T0=$(now); start_loop "$PLAN1"; sleep 4
  for c in registry trigger vault; do upgrade_to B "$c"; done
  sleep 4; stop_loop
  show_timeline "$T0"
  after=$(probe_all "$PLAN1"); note "probes for the OLD plan after the full cascade: $after"
  [[ "$after" == *FAIL* ]] && record B-oldplan OBSERVED "the plan stored under v1 is unreadable after upgrading all contracts ($after)" || record B-oldplan OBSERVED "the plan stored under v1 stays readable ($after)"
  note "creating a plan under v2 (with the new field)"
  PLAN2=$(create_plan '{"memo":7}')
  if [ -n "$PLAN2" ]; then
    after2=$(probe_all "$PLAN2"); note "probes for the NEW plan $PLAN2: $after2"
    [[ "$after2" != *FAIL* ]] && record B-newplan PASS "a plan created under v2 is readable ($after2)" || record B-newplan FAIL "new plan unreadable ($after2)"
  else record B-newplan OBSERVED "create_plan with the new field was rejected (see output above)"; fi
  note "rolling back to v1"
  T0=$(now); rollback_all vault trigger registry
  r1=$(probe_all "$PLAN1"); note "OLD plan after the roll-back: $r1"
  [[ "$r1" != *FAIL* ]] && record B-back-old PASS "the v1 plan is readable again after the roll-back ($r1)" || record B-back-old FAIL "v1 plan still unreadable ($r1)"
  if [ -n "${PLAN2:-}" ]; then
    r2=$(probe_all "$PLAN2"); note "NEW plan (written by v2) after the roll-back: $r2"
    [[ "$r2" != *FAIL* ]] && record B-back-new OBSERVED "a plan written by v2 is still readable by v1 ($r2)" || record B-back-new OBSERVED "a plan written by v2 is NOT readable after rolling back to v1 ($r2)"
  fi
fi

summary
echo; echo "Scratch project kept at $WORK."
