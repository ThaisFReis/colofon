#!/usr/bin/env python3
"""Fees actually charged on calls to the protocol contracts (testnet).

Reads the `invoke_host_function` operations of the demo accounts from Horizon,
keeps the ones that call registry/vault/trigger (IDs from caatinga.artifacts.json)
and groups the charged fee (`fee_charged`) by function.

usage: python3 -I scripts/costs-from-horizon.py <account G...> [<account G...> ...]
"""
import base64, json, statistics, struct, subprocess, sys
from collections import defaultdict

HORIZON = "https://horizon-testnet.stellar.org"
art = json.load(open("caatinga.artifacts.json"))["networks"]["testnet"]["contracts"]
names = {v["contractId"]: k for k, v in art.items()}

def symbol(b64):
    raw = base64.b64decode(b64)
    kind, = struct.unpack(">I", raw[:4])
    if kind != 15:  # SCV_SYMBOL
        return None
    n, = struct.unpack(">I", raw[4:8])
    return raw[8:8 + n].decode()

def _cid(strkey):
    return base64.b32decode(strkey)[1:33]

fees = defaultdict(list)
for account in sys.argv[1:]:
    url = f"{HORIZON}/accounts/{account}/operations?order=desc&limit=100&join=transactions"
    body = subprocess.run(["curl", "-sf", url], capture_output=True, check=True).stdout
    for op in json.loads(body)["_embedded"]["records"]:
        if op["type"] != "invoke_host_function" or op.get("function") != "HostFunctionTypeHostFunctionTypeInvokeContract":
            continue
        params = op.get("parameters", [])
        if len(params) < 2:
            continue
        contract = op.get("address") or ""
        fn = symbol(params[1]["value"])
        # the first parameter is the called contract (Address in XDR); we compare by resolved name
        target = next((n for cid, n in names.items() if cid == contract), None)
        if target is None:
            # Horizon does not always fill in `address`; try decoding the contract from parameter 0
            try:
                raw = base64.b64decode(params[0]["value"])
                from_xdr = raw[-32:]
                target = next((n for cid, n in names.items() if _cid(cid) == from_xdr), None)
            except Exception:
                target = None
        if target and fn and op["transaction_successful"]:
            fees[f"{target}.{fn}"].append(int(op["transaction"]["fee_charged"]))

print(f"{'function':28} {'n':>3} {'fee charged (stroops)':>24} {'XLM':>10}")
for k in sorted(fees):
    v = fees[k]
    med = int(statistics.median(v))
    print(f"{k:28} {len(v):>3} {med:>24,} {med / 1e7:>10.5f}")
