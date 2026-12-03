#!/usr/bin/env bash
# Open/close TCP listen port for enter VLESS Reality inbound (ufw only).
set -euo pipefail

log() { echo "apply-protocol-vless: $*"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}"
REPO=""
if [ -f "${HOST_DIR}/REPO" ]; then
  REPO="$(tr -d '\r\n' <"${HOST_DIR}/REPO")"
fi
SING_BOX_DIR="${SING_BOX_HOST:-}"
if [ -z "$SING_BOX_DIR" ] && [ -n "$REPO" ]; then
  SING_BOX_DIR="${REPO}/sing-box"
fi
if [ -z "$SING_BOX_DIR" ]; then
  SING_BOX_DIR="/opt/sing-box"
fi
PROTOCOLS_JSON="${SING_BOX_DIR}/admin/protocols.json"

json_get() {
  local key="$1"
  python3 - "$PROTOCOLS_JSON" "$key" <<'PY'
import json, sys
path, key = sys.argv[1], sys.argv[2]
try:
    data = json.load(open(path, encoding="utf-8"))
except Exception:
    sys.exit(1)
block = (data or {}).get("vless_reality") or {}
val = block.get(key)
if val is None:
    sys.exit(1)
print(val)
PY
}

ufw_allow_tcp() {
  local port="$1"
  if command -v ufw >/dev/null 2>&1; then
    ufw allow "${port}/tcp" comment "tunnelops-vless" >/dev/null 2>&1 || true
  fi
}

ufw_delete_tcp() {
  local port="$1"
  if command -v ufw >/dev/null 2>&1; then
    ufw delete allow "${port}/tcp" >/dev/null 2>&1 || true
  fi
}

if [ ! -f "$PROTOCOLS_JSON" ]; then
  log "FAIL: missing ${PROTOCOLS_JSON}"
  exit 1
fi

ENABLED="$(json_get enabled 2>/dev/null || echo false)"
PORT="$(json_get listen_port 2>/dev/null || echo 443)"
case "$PORT" in
  ''|*[!0-9]*) PORT=443 ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  PORT=443
fi

case "$(echo "$ENABLED" | tr '[:upper:]' '[:lower:]')" in
  1|true|yes|on)
    log "enable TCP ${PORT}"
    ufw_allow_tcp "$PORT"
    log "OK enabled :${PORT}/tcp"
    ;;
  *)
    log "disable TCP ${PORT}"
    ufw_delete_tcp "$PORT"
    log "OK disabled :${PORT}/tcp"
    ;;
esac
