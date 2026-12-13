#!/bin/bash
# Apply LAN ACL + admin UI allowlist + peer isolation into vpn-core netns.
set -euo pipefail

CORE="${VPN_CORE_CONTAINER:-vpn-core}"
ADMIN_DIR="${SING_BOX_DIR:-/opt/sing-box}/admin"
SCRIPT="${ADMIN_DIR}/access-policy.sh"

if [ ! -f "$SCRIPT" ]; then
  echo "no $SCRIPT — save access policy in admin UI first"
  exit 0
fi

if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  echo "ERROR: $CORE not running"
  exit 1
fi

docker exec -i "$CORE" sh < "$SCRIPT"
echo "apply-access-policy: done"
