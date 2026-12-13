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
IFACE="wg-plain"
CHAIN="TO_LAN_ACL"

PID="$(docker inspect -f '{{.State.Pid}}' "$AMNEZIA" 2>/dev/null || true)"
if [ -z "$PID" ] || [ "$PID" = "0" ]; then
  echo "ERROR: $AMNEZIA not running"
  exit 1
fi
ns() { nsenter -t "$PID" -n "$@"; }

if [ ! -f "$POLICY_JSON" ]; then
  echo "access_policy.json missing"
  exit 0
fi

# Parse lans[] (or legacy lan_cidr/lan_allow) into lines: CIDR|ip1 ip2 ...
mapfile -t LAN_ROWS < <(POLICY_JSON="$POLICY_JSON" python3 - <<'PY'
import json, os
from pathlib import Path
p = Path(os.environ["POLICY_JSON"])
d = json.loads(p.read_text(encoding="utf-8"))
lans = d.get("lans")
if isinstance(lans, list) and lans:
    for lan in lans:
        if not isinstance(lan, dict):
            continue
        cidr = (lan.get("cidr") or "").strip()
        if not cidr:
            continue
        allow = " ".join(str(x) for x in (lan.get("allow") or []) if x)
        print(f"{cidr}|{allow}")
else:
    cidr = (d.get("lan_cidr") or os.environ.get("DEFAULT_LAN_CIDR", "")).strip()
    allow = " ".join(str(x) for x in (d.get("lan_allow") or []) if x)
    if cidr:
        print(f"{cidr}|{allow}")
PY
)

if [ "${#LAN_ROWS[@]}" -eq 0 ]; then
  echo "LAN not configured"
  exit 0
fi

ns ip link show "$IFACE" >/dev/null 2>&1 || { echo "wg-plain missing"; exit 0; }
ns iptables -N "$CHAIN" 2>/dev/null || ns iptables -F "$CHAIN"

for row in "${LAN_ROWS[@]}"; do
  LAN_CIDR="${row%%|*}"
  ALLOW_STR="${row#*|}"
  # shellcheck disable=SC2206
  LAN_ALLOW=(${ALLOW_STR:-})
  [ -n "$LAN_CIDR" ] || continue
  ns ip route replace "$LAN_CIDR" dev "$IFACE" || true
  for ip in "${LAN_ALLOW[@]:-}"; do
    [ -n "$ip" ] || continue
    ns iptables -A "$CHAIN" -s "${ip}/32" -d "$LAN_CIDR" -j ACCEPT
  done
  while ns iptables -C FORWARD -d "$LAN_CIDR" -i awg0 -j "$CHAIN" 2>/dev/null; do
    ns iptables -D FORWARD -d "$LAN_CIDR" -i awg0 -j "$CHAIN" || break
  done
  while ns iptables -C FORWARD -d "$LAN_CIDR" -i wg-plain -j "$CHAIN" 2>/dev/null; do
    ns iptables -D FORWARD -d "$LAN_CIDR" -i wg-plain -j "$CHAIN" || break
  done
  ns iptables -I FORWARD 1 -d "$LAN_CIDR" -i awg0 -j "$CHAIN"
  ns iptables -I FORWARD 1 -d "$LAN_CIDR" -i wg-plain -j "$CHAIN"
  echo "lan-access fallback: $LAN_CIDR allow ${LAN_ALLOW[*]:-}"
done
ns iptables -A "$CHAIN" -j DROP
