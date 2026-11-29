#!/bin/bash
# Supervisor: keep sing-box alive and allow fast in-place reload via pkill.
set -euo pipefail

VPN_SUBNET="${VPN_SUBNET:-}"
VPN_INTERNAL_SUBNET="${VPN_INTERNAL_SUBNET:-}"

mkdir -p /dev/net
[ -c /dev/net/tun ] || mknod /dev/net/tun c 10 200

setup_routes() {
  for _ in $(seq 1 80); do
    ip link show tun0 >/dev/null 2>&1 && break
    sleep 0.05
  done
  if ! ip link show tun0 >/dev/null 2>&1; then
    echo "start.sh: tun0 missing after sing-box start" >&2
    return 1
  fi
  ip route replace default dev tun0 table 100
  if [ -n "$VPN_INTERNAL_SUBNET" ]; then
    ip route replace "$VPN_INTERNAL_SUBNET" dev eth1 table 100 2>/dev/null || true
    ip rule add to "$VPN_INTERNAL_SUBNET" lookup main priority 45 2>/dev/null || true
  fi
  if [ -n "$VPN_SUBNET" ]; then
    ip rule add to "$VPN_SUBNET" lookup main priority 50 2>/dev/null || true
    ip rule add from "$VPN_SUBNET" lookup 100 priority 100 2>/dev/null || true
  fi
}

while true; do
  /opt/sing-box/sing-box run -c /opt/sing-box/config.json &
  SB_PID=$!
  if setup_routes; then
    echo "start.sh: sing-box pid=$SB_PID routes OK"
  else
    echo "start.sh: routes failed; killing sing-box" >&2
    kill "$SB_PID" 2>/dev/null || true
  fi
  wait "$SB_PID" || true
  echo "start.sh: sing-box exited; restarting"
  sleep 0.05
done
