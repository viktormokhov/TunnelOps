#!/bin/bash
# nDPI netfilter в netns Amnezia — обязателен для блокировок P2P по клиентам в админке.
# Требует install-ndpi.sh (модуль xt_ndpi на хосте).
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
POLICY="${TRAFFIC_POLICY_FILE:-/opt/sing-box/admin/traffic-blocks.iptables}"
HOST_SCRIPTS="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}/scripts"
NDPI_KMOD="$(find "/lib/modules/$(uname -r)" -name 'xt_ndpi.ko' -print -quit 2>/dev/null || true)"

if [ ! -f "$POLICY" ]; then
  echo "Нет $POLICY — сохраните блокировки в админке (вкладка Клиенты)."
  exit 0
fi

PID="$(docker inspect --format '{{.State.Pid}}' "$AMNEZIA" 2>/dev/null || true)"
if [ -z "$PID" ] || [ "$PID" = "0" ]; then
  echo "ERROR: контейнер $AMNEZIA не запущен"
  exit 1
fi

run_in_netns() {
  nsenter -t "$PID" -n -- "$@"
}

if [ -f "$NDPI_KMOD" ]; then
  modprobe xt_ndpi 2>/dev/null || insmod "$NDPI_KMOD" 2>/dev/null || true
fi

HAVE_NDPI=0
if lsmod | grep -q xt_ndpi; then
  HAVE_NDPI=1
else
  echo "WARN: xt_ndpi не загружен — только TO_CLIENT_DISABLED. Потом: bash ${HOST_SCRIPTS}/install-ndpi.sh"
fi

drop_chain() {
  local name="$1"
  run_in_netns iptables -D FORWARD -j "$name" 2>/dev/null || true
  run_in_netns iptables -F "$name" 2>/dev/null || true
  run_in_netns iptables -X "$name" 2>/dev/null || true
}

DISABLED_CHAIN="TO_CLIENT_DISABLED"
drop_chain "$DISABLED_CHAIN"
run_in_netns iptables -N "$DISABLED_CHAIN" 2>/dev/null || run_in_netns iptables -F "$DISABLED_CHAIN"
run_in_netns iptables -D FORWARD -j "$DISABLED_CHAIN" 2>/dev/null || true
run_in_netns iptables -I FORWARD 1 -j "$DISABLED_CHAIN"

CHAIN="TO_NDPI_BLOCK"
if [ "$HAVE_NDPI" = "1" ]; then
  drop_chain "$CHAIN"
  run_in_netns iptables -N "$CHAIN" 2>/dev/null || run_in_netns iptables -F "$CHAIN"
  run_in_netns iptables -D FORWARD -j "$CHAIN" 2>/dev/null || true
  run_in_netns iptables -I FORWARD 2 -j "$CHAIN"
fi

# Только заранее известные формы строк из traffic_policy.py — без bash -c.
apply_policy_line() {
  local line="$1"
  local ip proto
  if [[ "$line" =~ ^iptables\ -A\ TO_CLIENT_DISABLED\ -i\ awg0\ -s\ ([0-9]{1,3}(\.[0-9]{1,3}){3})/32\ -j\ DROP$ ]]; then
    ip="${BASH_REMATCH[1]}"
    run_in_netns iptables -A TO_CLIENT_DISABLED -i awg0 -s "${ip}/32" -j DROP
    return 0
  fi
  if [[ "$line" =~ ^iptables\ -A\ TO_NDPI_BLOCK\ -i\ awg0\ -s\ ([0-9]{1,3}(\.[0-9]{1,3}){3})/32\ -m\ ndpi\ --([a-z0-9_]+)\ -j\ DROP$ ]]; then
    if [ "$HAVE_NDPI" != "1" ]; then
      return 0
    fi
    ip="${BASH_REMATCH[1]}"
    proto="${BASH_REMATCH[3]}"
    run_in_netns iptables -A TO_NDPI_BLOCK -i awg0 -s "${ip}/32" -m ndpi --"${proto}" -j DROP
    return 0
  fi
  echo "WARN: skip unsafe policy line"
  return 0
}

while IFS= read -r line; do
  [ -z "$line" ] && continue
  [[ "$line" =~ ^# ]] && continue
  if [[ "$line" == iptables* ]]; then
    apply_policy_line "$line"
  fi
done < "$POLICY"

if [ "$HAVE_NDPI" = "1" ]; then
  echo "nDPI правила применены в netns $AMNEZIA (PID $PID), цепочка $CHAIN"
else
  echo "disabled-client правила применены ($DISABLED_CHAIN); nDPI пропущен"
fi
