#!/usr/bin/env bash
# Счётчики трафика VLESS-exit (нет kernel iface) через iptables в netns vpn-core.
set -euo pipefail

CORE="${VPN_CORE_CONTAINER:-vpn-core}"
SING_BOX_DIR="${SING_BOX_DIR:-/opt/sing-box}"
ROUTING="${SING_BOX_DIR}/admin/routing.json"
CHAIN="TUNNEL_OPS_VLESS_EXIT"

if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  echo "ok=0"
  exit 0
fi
if [[ ! -f "$ROUTING" ]]; then
  echo "ok=0"
  exit 0
fi

PID="$(docker inspect -f '{{.State.Pid}}' "$CORE")"
if [[ -z "$PID" || "$PID" == "0" ]]; then
  echo "ok=0"
  exit 0
fi
ns() { nsenter -t "$PID" -n "$@"; }

ns iptables -N "$CHAIN" 2>/dev/null || true
ns iptables -C OUTPUT -j "$CHAIN" 2>/dev/null || ns iptables -I OUTPUT 1 -j "$CHAIN"
ns iptables -C INPUT -j "$CHAIN" 2>/dev/null || ns iptables -I INPUT 1 -j "$CHAIN"

# id ip  — только vless exits с endpoint host/IP
mapfile -t rows < <(
  python3 - "$ROUTING" <<'PY'
import json, re, socket, sys
from pathlib import Path

data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
host_re = re.compile(r"^\[?([^\]]+?)\]?(?::(\d+))?$")
for ex in data.get("custom_exits") or []:
    if not isinstance(ex, dict):
        continue
    proto = str(ex.get("protocol") or "").lower()
    if "vless" not in proto:
        continue
    eid = str(ex.get("id") or "").strip()
    tunnel = ex.get("tunnel") if isinstance(ex.get("tunnel"), dict) else {}
    endpoint = str((tunnel or {}).get("endpoint") or "").strip()
    if not eid or not endpoint:
        continue
    m = host_re.match(endpoint)
    host = (m.group(1) if m else endpoint).strip()
    if not host:
        continue
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
        ips = sorted({i[4][0] for i in infos if i and i[4]})
    except OSError:
        ips = [host] if re.match(r"^\d+\.\d+\.\d+\.\d+$", host) else []
    for ip in ips:
        if re.match(r"^\d+\.\d+\.\d+\.\d+$", ip):
            print(f"{eid} {ip}")
PY
)

for row in "${rows[@]:-}"; do
  [[ -n "$row" ]] || continue
  eid="${row%% *}"
  ip="${row##* }"
  [[ -n "$eid" && -n "$ip" ]] || continue
  ns iptables -C "$CHAIN" -d "${ip}/32" -m comment --comment "to:${eid}" -j RETURN 2>/dev/null \
    || ns iptables -A "$CHAIN" -d "${ip}/32" -m comment --comment "to:${eid}" -j RETURN
  ns iptables -C "$CHAIN" -s "${ip}/32" -m comment --comment "from:${eid}" -j RETURN 2>/dev/null \
    || ns iptables -A "$CHAIN" -s "${ip}/32" -m comment --comment "from:${eid}" -j RETURN
done

DUMP="$(ns iptables -L "$CHAIN" -v -n -x 2>/dev/null || true)"
python3 - "$DUMP" <<'PY'
import re, sys
dump = sys.argv[1] if len(sys.argv) > 1 else ""
#  pkts bytes ... /* to:<exit-id> */
rx: dict[str, int] = {}
tx: dict[str, int] = {}
for line in dump.splitlines():
    m = re.match(r"^\s*\d+\s+(\d+)\s+.*(/\*\s*(to|from):([a-zA-Z0-9_.-]+)\s*\*/)", line)
    if not m:
        continue
    raw = int(m.group(1))
    kind = m.group(3)
    eid = m.group(4)
    if kind == "to":
        tx[eid] = tx.get(eid, 0) + raw
    else:
        rx[eid] = rx.get(eid, 0) + raw
for eid in sorted(set(rx) | set(tx)):
    print(f"exit:{eid} rx={rx.get(eid, 0)} tx={tx.get(eid, 0)}")
PY

echo "ok=1"
