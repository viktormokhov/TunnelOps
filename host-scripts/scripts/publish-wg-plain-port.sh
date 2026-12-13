#!/bin/bash
set -euo pipefail
CORE="${VPN_CORE_CONTAINER:-vpn-core}"
AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
PORT=995
CIP="$(docker inspect -f '{{(index .NetworkSettings.Networks "bridge").IPAddress}}' "$CORE")"
if [[ -z "$CIP" ]]; then
  echo "cannot resolve vpn-core bridge IP" >&2
  exit 1
fi
echo "CIP=$CIP (core=$CORE)"

# Clean broken DNAT rules if any
iptables -t nat -D PREROUTING -p udp --dport "$PORT" -j DNAT --to-destination :995 2>/dev/null || true
iptables -t nat -D OUTPUT -p udp --dport "$PORT" -j DNAT --to-destination :995 2>/dev/null || true

iptables -t nat -C PREROUTING -p udp --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}" 2>/dev/null \
  || iptables -t nat -A PREROUTING -p udp --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}"
iptables -t nat -C OUTPUT -p udp -o lo --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}" 2>/dev/null \
  || iptables -t nat -A OUTPUT -p udp -o lo --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}"
iptables -C DOCKER-USER -p udp -d "$CIP" --dport "$PORT" -j ACCEPT 2>/dev/null \
  || iptables -I DOCKER-USER -p udp -d "$CIP" --dport "$PORT" -j ACCEPT

iptables -t nat -L PREROUTING -n -v | grep "$PORT" || true
echo "--- awg0 ---"
docker exec "$AMNEZIA" awg show awg0 | head -10
echo "--- wg-plain ---"
PID="$(docker inspect -f '{{.State.Pid}}' "$CORE")"
nsenter -t "$PID" -n wg show wg-plain
nsenter -t "$PID" -n ss -ulnp | grep -E '995|997' || true
