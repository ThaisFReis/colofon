#!/usr/bin/env bash
# Refuses an asset whose issuer can claw back: a clawback from the pool's balance
# would leave notes without backing (threat model, pool section). The contract
# cannot read the issuer's flags, so this runs before deploy and in the demo.
# usage: scripts/pool-asset-check.sh <issuer G...> [horizon url]
set -euo pipefail
ISSUER=${1:?issuer account}; HORIZON=${2:-https://horizon-testnet.stellar.org}
flags=$(curl -sf "$HORIZON/accounts/$ISSUER" | jq -c .flags) || { echo "could not read the issuer from $HORIZON"; exit 1; }
echo "issuer $ISSUER flags: $flags ($(date -u +%FT%TZ), $HORIZON)"
if [ "$(jq -r .auth_clawback_enabled <<<"$flags")" != "false" ]; then
  echo "refused: the issuer has auth_clawback_enabled"; exit 1
fi
[ "$(jq -r .auth_revocable <<<"$flags")" = "true" ] && echo "warning: auth_revocable = true, the issuer can freeze the whole pool (withdrawals revert until it is lifted)"
echo "ok: no clawback"
