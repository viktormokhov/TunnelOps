#!/usr/bin/env bash
# ESTABLISHED peer IPs на host listen VLESS (до socat/publish).
set -euo pipefail

port="${1:-}"
if ! [[ "$port" =~ ^[0-9]+$ ]] || [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
  echo "usage: vless-presence-peers.sh <tcp-port>" >&2
  exit 2
fi

ss -H -tn state established "( sport = :${port} )" 2>/dev/null \
  | awk 'NF >= 4 { print $4 }' \
  | while read -r peer; do
      # peer = ip:port или [ipv6]:port
      ip="${peer%:*}"
      if [[ "$ip" == \[* ]]; then
        ip="${ip#\[}"
        ip="${ip%\]}"
      fi
      case "$ip" in
        ""|'*'|'0.0.0.0'|'::'|'127.'*|'::1') continue ;;
        172.17.*|172.18.*|172.30.*|10.8.1.*) continue ;;
      esac
      printf '%s\n' "$ip"
    done \
  | sort -u
