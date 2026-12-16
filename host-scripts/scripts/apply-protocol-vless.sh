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
  PORT=443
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

# iptables с реальным exit code (host_ufw глотает ошибки).
host_ipt() {
  if command -v nsenter >/dev/null 2>&1; then
    nsenter -t 1 -m -u -i -n -- iptables "$@"
    return $?
  fi
  iptables "$@"
}

core_ip() {
  docker inspect -f '{{(index .NetworkSettings.Networks "bridge").IPAddress}}' "$CORE" 2>/dev/null || true
}

tcp_published() {
  docker port "$CORE" 2>/dev/null | grep -qE "(^|[^0-9])${1}/tcp"
}

public_ip() {
  local hip
  hip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.*src \([0-9.]*\).*/\1/p' | head -1)"
  echo "$hip"
}

ensure_host_map() {
  local port="$1"
  local ip hip
  ip="$(core_ip)"
  if [ -z "$ip" ]; then
    log "WARN: no bridge IP for ${CORE}"
    return 1
  fi
  docker rm -f "$MAPPER_NAME" >/dev/null 2>&1 || true
  host_ipt -t nat -C PREROUTING -p tcp --dport "$port" -j DNAT --to-destination "${ip}:${port}" 2>/dev/null \
    || host_ipt -t nat -I PREROUTING -p tcp --dport "$port" -j DNAT --to-destination "${ip}:${port}"
  host_ipt -C FORWARD -p tcp -d "$ip" --dport "$port" -j ACCEPT 2>/dev/null \
    || host_ipt -I FORWARD -p tcp -d "$ip" --dport "$port" -j ACCEPT
  host_ipt -C FORWARD -p tcp -s "$ip" --sport "$port" -j ACCEPT 2>/dev/null \
    || host_ipt -I FORWARD -p tcp -s "$ip" --sport "$port" -j ACCEPT
  hip="$(public_ip)"
  if [ -n "$hip" ]; then
    host_ipt -t nat -C OUTPUT -p tcp -d "$hip" --dport "$port" -j DNAT --to-destination "${ip}:${port}" 2>/dev/null \
      || host_ipt -t nat -I OUTPUT -p tcp -d "$hip" --dport "$port" -j DNAT --to-destination "${ip}:${port}"
  fi
  sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
  log "published host :${port} -> ${ip}:${port} via DNAT"
}

remove_host_map() {
  local port="${1:-}"
  local ip hip
  docker rm -f "$MAPPER_NAME" >/dev/null 2>&1 || true
  [ -n "$port" ] || return 0
  ip="$(core_ip)"
  hip="$(public_ip)"
  if [ -n "$ip" ]; then
    host_ipt -t nat -D PREROUTING -p tcp --dport "$port" -j DNAT --to-destination "${ip}:${port}" 2>/dev/null || true
    host_ipt -D FORWARD -p tcp -d "$ip" --dport "$port" -j ACCEPT 2>/dev/null || true
    host_ipt -D FORWARD -p tcp -s "$ip" --sport "$port" -j ACCEPT 2>/dev/null || true
  fi
  if [ -n "$hip" ] && [ -n "$ip" ]; then
    host_ipt -t nat -D OUTPUT -p tcp -d "$hip" --dport "$port" -j DNAT --to-destination "${ip}:${port}" 2>/dev/null || true
  fi
}

ufw_delete_vless_rules() {
  local port="$1"
  host_ufw ufw delete allow "${port}/tcp"
  host_ufw ufw delete limit "${port}/tcp"
}

ensure_vless_input_limits() {
  local port="$1"
  local chain="TUNNELOPS-VLESS"
  host_ipt -N "$chain" 2>/dev/null || true
  host_ipt -F "$chain" 2>/dev/null || true
  host_ipt -A "$chain" -p tcp --dport "$port" -m connlimit --connlimit-above 256 --connlimit-mask 32 -j REJECT --reject-with tcp-reset
  host_ipt -A "$chain" -p tcp --dport "$port" --syn -m hashlimit \
    --hashlimit-name "tovless${port}" --hashlimit-mode srcip \
    --hashlimit-above 80/sec --hashlimit-burst 160 --hashlimit-htable-expire 60000 -j DROP
  # без ACCEPT пакеты уходят в ufw-user-input limit/recent
  host_ipt -A "$chain" -j ACCEPT
  if ! host_ipt -C INPUT -p tcp --dport "$port" -j "$chain" 2>/dev/null; then
    host_ipt -I INPUT 1 -p tcp --dport "$port" -j "$chain"
  fi
  # DNAT → FORWARD, не INPUT
  if ! host_ipt -C FORWARD -p tcp --dport "$port" -j "$chain" 2>/dev/null; then
    host_ipt -I FORWARD 1 -p tcp --dport "$port" -j "$chain"
  fi
  log "INPUT/FORWARD limits on :${port}/tcp (connlimit 256, syn 80/s, ACCEPT)"
}

remove_vless_input_limits() {
  local port="$1"
  local chain="TUNNELOPS-VLESS"
  while host_ipt -C INPUT -p tcp --dport "$port" -j "$chain" 2>/dev/null; do
    host_ipt -D INPUT -p tcp --dport "$port" -j "$chain" || break
  done
  while host_ipt -C FORWARD -p tcp --dport "$port" -j "$chain" 2>/dev/null; do
    host_ipt -D FORWARD -p tcp --dport "$port" -j "$chain" || break
  done
  host_ipt -F "$chain" 2>/dev/null || true
  host_ipt -X "$chain" 2>/dev/null || true
}

if [ ! -f "$PROTOCOLS_JSON" ]; then
  log "FAIL: missing ${PROTOCOLS_JSON}"
  exit 1
fi

read_vless_cfg

if [ "$ENABLED" -eq 1 ]; then
  log "enable TCP ${PORT}"
  ufw_delete_vless_rules "$PORT"
  host_ufw ufw allow "${PORT}/tcp" comment "tunnelops-vless"
  ensure_vless_input_limits "$PORT" || log "WARN: iptables vless limits failed"
  if tcp_published "$PORT"; then
    log "tcp :${PORT} already on docker publish"
  else
    ensure_host_map "$PORT" || true
  fi
  log "OK enabled :${PORT}/tcp"
else
  log "disable TCP ${PORT}"
  ufw_delete_vless_rules "$PORT"
  remove_vless_input_limits "$PORT"
  remove_host_map "$PORT"
  log "OK disabled :${PORT}/tcp"
fi
