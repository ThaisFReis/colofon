#!/usr/bin/env python3
"""Re-run the pool authorization mutations (docs/pool-mutation-tests.md).

Disables one guard at a time in contracts/pool/src/lib.rs and runs the one test that
must catch it. Run it in a disposable checkout, after `npm run test:pool` has built the
verifiers. It restores lib.rs and the test snapshots when it finishes, even on error.
Exit code 0 only if the baseline is green and every mutation is caught.
"""
import subprocess, re, sys, os
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB=REPO+"/contracts/pool/src/lib.rs"
orig=open(LIB).read()
def in_fn(fn, old, new):
    i=orig.index("fn %s("%fn)
    j=orig.index(old,i)
    return orig[:j]+new+orig[j+len(old):]
def auth(fn, who):
    return lambda: in_fn(fn, who+".require_auth();", who+";")
C="Self::compliance(env.clone())?"; A="Self::admin(env.clone())?"
M=[
 ("unfreeze_plan","Compliance authorization","privileged_operations_require_the_assigned_role",auth("unfreeze_plan",C)),
 ("freeze_note","Compliance authorization","privileged_operations_require_the_assigned_role",auth("freeze_note",C)),
 ("set_compliance","Compliance authorization","privileged_operations_require_the_assigned_role",auth("set_compliance",C)),
 ("unpause","Compliance authorization","privileged_operations_require_the_assigned_role",auth("unpause",C)),
 ("upgrade","Admin authorization","privileged_operations_require_the_assigned_role",auth("upgrade",A)),
 ("verify_exit","Canonical nullifier check","exit_and_clawback_reject_non_canonical_nullifiers",lambda: in_fn("verify_exit","if !canonical(nullifier) {","if false && !canonical(nullifier) {")),
 ("spend","Denomination spend limit","exhausted_denomination_rejects_an_otherwise_valid_note",lambda: in_fn("spend","if t.spent >= t.next_index {","if false && t.spent >= t.next_index {")),
 ("freeze_plan","Compliance authorization","admin_is_not_compliance",auth("freeze_plan",C)),
 ("pause","Compliance authorization","admin_is_not_compliance",auth("pause",C)),
 ("check_nullifier","Canonical withdrawal nullifier check","non_canonical_nullifier_cannot_double_spend",lambda: in_fn("check_nullifier","if !canonical(nullifier) {","if false && !canonical(nullifier) {")),
 ("withdraw","Note-root history check","old_root_in_history_is_accepted_and_unknown_root_is_not",lambda: in_fn("withdraw","if !t.roots.contains(&note_root) {","if false && !t.roots.contains(&note_root) {")),
 ("withdraw","Withdrawal proof verification","invalid_proof_is_rejected",lambda: in_fn("withdraw","if !VerifierClient::new(&env, &links.note_verifier)","if false && !VerifierClient::new(&env, &links.note_verifier)")),
]
def cargo(test=None):
    cmd=["cargo","test","--locked","--manifest-path","contracts/pool/Cargo.toml"]
    if test: cmd+=["test::"+test,"--","--exact"]
    return subprocess.run(cmd,cwd=REPO,capture_output=True,text=True)
res=[]
try:
    r=cargo(); m=re.search(r"test result: (\w+)\. (\d+) passed; (\d+) failed",r.stdout)
    print("BASELINE",m.group(0) if m else r.stderr[-400:],flush=True)
    if not m or m.group(3)!="0": sys.exit(2)
    for fn,guard,test,mut in M:
        src=mut(); assert src!=orig, (fn,guard)
        open(LIB,"w").write(src)
        r=cargo(test)
        out=r.stdout+r.stderr
        if "error[E" in out or "could not compile" in out: v="COMPILE ERROR"
        elif re.search(r"1 passed; 0 failed",out): v="SURVIVED"
        elif re.search(r"test result: FAILED\. 0 passed; 1 failed",out): v="Caught"
        elif "running 0 tests" in out: v="TEST NOT FOUND"
        else: v="UNKNOWN"
        print(f"{fn} | {guard} | {test} | {v}",flush=True); res.append((fn,guard,test,v))
finally:
    open(LIB,"w").write(orig)
    subprocess.run(["git","checkout","--","contracts/pool/test_snapshots"],cwd=REPO)
caught=sum(1 for r in res if r[3]=="Caught")
print(f"{caught}/{len(M)} caught")
sys.exit(0 if caught==len(M) and len(res)==len(M) else 1)
