#!/usr/bin/env bash
# Open VLESS Reality TCP on enter: host ufw + publish to vpn-core netns.
set -euo pipefail

log() { echo "apply-protocol-vless: $*"; }

HOST_DIR="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}"
CORE="${VPN_CORE_CONTAINER:-vpn-core}"
MAPPER_NAME="vless-tcp-map"
REPO=""
if [ -f "${HOST_DIR}/REPO" ]; then
  REPO="$(tr -d '\r\n' <"${HOST_DIR}/REPO")"
fi
if [ -z "${SING_BOX_DIR:-}" ] && [ -n "${SING_BOX_HOST:-}" ]; then
  SING_BOX_DIR="$SING_BOX_HOST"
fi
pick_sing_box() {
  local cand
  for cand in "$@" /opt/sing-box ${REPO:+"$REPO/sing-box"}; do
    [ -n "$cand" ] || continue
    if [ -f "${cand}/admin/protocols.json" ]; then
      echo "$cand"
      return 0
    fi
  done
  echo "/opt/sing-box"
}
SING_BOX_DIR="$(pick_sing_box "${SING_BOX_DIR:-}")"
PROTOCOLS_JSON="${SING_BOX_DIR}/admin/protocols.json"

read_vless_cfg() {
  ENABLED=0
  PORT=8443
  local chunk p
  chunk="$(tr -d '\n' <"$PROTOCOLS_JSON" | sed -n 's/.*"vless_reality"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p')"
  if echo "$chunk" | grep -qE '"enabled"[[:space:]]*:[[:space:]]*true'; then
    ENABLED=1
  fi
  p="$(echo "$chunk" | sed -n 's/.*"listen_port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
  if [ -n "$p" ] && [ "$p" -ge 1 ] && [ "$p" -le 65535 ]; then
    PORT="$p"
  fi
}

host_ufw() {
  if command -v nsenter >/dev/null 2>&1; then
    nsenter -t 1 -m -u -i -n -- "$@" >/dev/null 2>&1 || true
    return 0
  fi
  if command -v ufw >/dev/null 2>&1; then
    "$@" >/dev/null 2>&1 || true
  fi
}

core_ip() {
  docker inspect -f '{{(index .NetworkSettings.Networks "bridge").IPAddress}}' "$CORE" 2>/dev/null || true
}

tcp_published() {
  docker port "$CORE" 2>/dev/null | grep -qE "(^|[^0-9])${1}/tcp"
}

ensure_host_map() {
  local port="$1"
  local ip
  ip="$(core_ip)"
  if [ -z "$ip" ]; then
    log "WARN: no bridge IP for ${CORE}"
    return 1
  fi
  if ss -tln 2>/dev/null | grep -qE ":${port}\\b" || ss -tlnp 2>/dev/null | grep -qE ":${port}\\b"; then
    if docker ps --format '{{.Names}}' | grep -qx "$MAPPER_NAME"; then
      log "host map :${port} via ${MAPPER_NAME} ok"
      return 0
    fi
  fi
  docker rm -f "$MAPPER_NAME" >/dev/null 2>&1 || true
  if docker run -d --name "$MAPPER_NAME" --restart unless-stopped --network host \
    alpine/socat:1.8.0.3 TCP-LISTEN:"${port}",fork,reuseaddr TCP:"${ip}:${port}" >/dev/null; then
    log "published host :${port} -> ${ip}:${port} via socat"
    return 0
  fi
  log "WARN: socat publish failed"
  return 1
}

remove_host_map() {
  docker rm -f "$MAPPER_NAME" >/dev/null 2>&1 || true
}

if [ ! -f "$PROTOCOLS_JSON" ]; then
  log "FAIL: missing ${PROTOCOLS_JSON}"
  exit 1
fi

read_vless_cfg

if [ "$ENABLED" -eq 1 ]; then
  log "enable TCP ${PORT}"
  host_ufw ufw allow "${PORT}/tcp" comment "tunnelops-vless"
  if tcp_published "$PORT"; then
    log "tcp :${PORT} already on docker publish"
  else
    ensure_host_map "$PORT" || true
  fi
  log "OK enabled :${PORT}/tcp"
else
  log "disable TCP ${PORT}"
  host_ufw ufw delete allow "${PORT}/tcp"
  remove_host_map
  log "OK disabled :${PORT}/tcp"
fi
