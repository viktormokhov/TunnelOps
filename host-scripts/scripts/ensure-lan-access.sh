#!/bin/bash
# Apply LAN / admin / peer-isolation policy (delegates to access-policy.sh when present).
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
ADMIN_DIR="${SING_BOX_DIR:-/opt/sing-box}/admin"
POLICY_JSON="${ADMIN_DIR}/access_policy.json"
HOST_SCRIPTS="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}/scripts"

if [ -x "${HOST_SCRIPTS}/apply-access-policy.sh" ] && [ -f "${ADMIN_DIR}/access-policy.sh" ]; then
  bash "${HOST_SCRIPTS}/apply-access-policy.sh"
  exit $?
fi

# Fallback when admin has not generated access-policy.sh yet
LAN_CIDR="${LAN_CIDR:-${DEFAULT_LAN_CIDR:-}}"
# shellcheck disable=SC2206
LAN_ALLOW=(${LAN_ALLOW:-})
IFACE="wg-plain"
CHAIN="TO_LAN_ACL"

PID="$(docker inspect -f '{{.State.Pid}}' "$AMNEZIA" 2>/dev/null || true)"
if [ -z "$PID" ] || [ "$PID" = "0" ]; then
  echo "ERROR: $AMNEZIA not running"
  exit 1
fi
ns() { nsenter -t "$PID" -n "$@"; }

if [ -f "$POLICY_JSON" ]; then
  eval "$(POLICY_JSON="$POLICY_JSON" python3 - <<'PY'
import json, os
from pathlib import Path
p = Path(os.environ["POLICY_JSON"])
d = json.loads(p.read_text(encoding="utf-8"))
  cidr = d.get("lan_cidr") or os.environ.get("DEFAULT_LAN_CIDR", "")
allow = " ".join(d.get("lan_allow") or [])
print(f"LAN_CIDR={cidr!r}")
print(f"LAN_ALLOW_STR={allow!r}")
PY
)"
  # shellcheck disable=SC2206
  LAN_ALLOW=(${LAN_ALLOW_STR:-})
fi

[ -n "$LAN_CIDR" ] || { echo "LAN_CIDR not configured"; exit 0; }

ns ip link show "$IFACE" >/dev/null 2>&1 || { echo "wg-plain missing"; exit 0; }
ns ip route replace "$LAN_CIDR" dev "$IFACE" || true
ns iptables -N "$CHAIN" 2>/dev/null || ns iptables -F "$CHAIN"
for ip in "${LAN_ALLOW[@]:-}"; do
  [ -n "$ip" ] || continue
  ns iptables -A "$CHAIN" -s "${ip}/32" -j ACCEPT
done
ns iptables -A "$CHAIN" -j DROP
while ns iptables -C FORWARD -d "$LAN_CIDR" -i awg0 -j "$CHAIN" 2>/dev/null; do
  ns iptables -D FORWARD -d "$LAN_CIDR" -i awg0 -j "$CHAIN" || break
done
ns iptables -I FORWARD 1 -d "$LAN_CIDR" -i awg0 -j "$CHAIN"
echo "lan-access fallback: $LAN_CIDR allow ${LAN_ALLOW[*]:-}"
