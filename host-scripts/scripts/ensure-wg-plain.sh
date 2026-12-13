#!/bin/bash
# Bring up plain WireGuard in vpn-core netns via host kernel module.
# Listen port from WG_PLAIN_PORT or protocols.json wireguard.listen_port (default 995).
# Does NOT touch awg0 / AmneziaWG.
set -euo pipefail

CORE="${VPN_CORE_CONTAINER:-vpn-core}"
IFACE="wg-plain"
SING_BOX_DIR="${SING_BOX_DIR:-/opt/sing-box}"
ADMIN_DIR="${SING_BOX_DIR}/admin"
PROTOCOLS_JSON="${PROTOCOLS_JSON:-${ADMIN_DIR}/protocols.json}"
ACCESS_POLICY_JSON="${ACCESS_POLICY_JSON:-${ADMIN_DIR}/access_policy.json}"
CONF_DIR="${AMNEZIA_AWG_DIR:-}"
if [ -z "$CONF_DIR" ]; then
  for cand in \
    /opt/tunnel-ops-host/compose/amnezia/awg \
    /opt/amnezia-awg2-data/awg \
    /opt/amnezia/awg
  do
    if [ -f "${cand}/wg-plain.key" ] || [ -f "${cand}/wg-plain.conf" ]; then
      CONF_DIR="$cand"
      break
    fi
  done
fi
CONF_DIR="${CONF_DIR:-/opt/amnezia-awg2-data/awg}"
PORT="${WG_PLAIN_PORT:-}"
if [ -z "$PORT" ] && [ -f "$PROTOCOLS_JSON" ]; then
  PORT="$(tr -d '\n' <"$PROTOCOLS_JSON" | sed -n 's/.*"wireguard"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p' | sed -n 's/.*"listen_port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
fi
PORT="${PORT:-995}"
VPN_SUBNET="${VPN_SUBNET:-}"
WG_PLAIN_VIP="${WG_PLAIN_VIP:-}"
json_get_string() {
  local path="$1" key="$2"
  [ -f "$path" ] || return 1
  tr -d '\n' <"$path" | sed -n "s/.*\"${key}\"[[:space:]]*:[[:space:]]*\"\\([^\"]*\\)\".*/\\1/p" | head -1
}
if [ -z "$VPN_SUBNET" ]; then
  VPN_SUBNET="$(json_get_string "$ACCESS_POLICY_JSON" "vpn_subnet" || true)"
fi
if [ -z "$WG_PLAIN_VIP" ]; then
  WG_PLAIN_VIP="$(json_get_string "$ACCESS_POLICY_JSON" "wg_plain_vip" || true)"
fi
if [[ -z "$WG_PLAIN_VIP" && -n "$VPN_SUBNET" ]]; then
  WG_PLAIN_VIP="${VPN_SUBNET%/*}"
  WG_PLAIN_VIP="${WG_PLAIN_VIP%.*}.253"
fi
[ -n "$WG_PLAIN_VIP" ] || { echo "WG_PLAIN_VIP not configured (set WG_PLAIN_VIP or VPN_SUBNET)" >&2; exit 1; }
ADDR="${WG_PLAIN_VIP}/32"

if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  echo "vpn-core container not running ($CORE)" >&2
  exit 1
fi
PID="$(docker inspect -f '{{.State.Pid}}' "$CORE")"
if [[ -z "$PID" || "$PID" == "0" ]]; then
  echo "vpn-core pid missing" >&2
  exit 1
fi

ns() { nsenter -t "$PID" -n "$@"; }

# Remove previous plain WG iface only (never kill amneziawg-go — that tears down awg0).
ns ip link del "$IFACE" 2>/dev/null || true

# Host kernel WireGuard inside container netns
ns ip link add "$IFACE" type wireguard

# Ubuntu 26.04+ AppArmor profile "wg" allows keys only under /etc/wireguard/
mkdir -p /etc/wireguard
install -m 600 "$CONF_DIR/wg-plain.key" /etc/wireguard/wg-plain.key
install -m 644 "$CONF_DIR/wg-plain.conf" /etc/wireguard/wg-plain.conf
TMP="$(mktemp)"
{
  echo "[Interface]"
  echo "PrivateKey = $(cat /etc/wireguard/wg-plain.key)"
  echo "ListenPort = $PORT"
  if [[ -f /etc/wireguard/wg-plain.conf ]]; then
    awk 'BEGIN{p=0} /^\[Peer\]/{p=1} p{print}' /etc/wireguard/wg-plain.conf
  fi
} >"$TMP"
install -m 600 "$TMP" /etc/wireguard/wg-plain.setconf
rm -f "$TMP"
ns wg setconf "$IFACE" /etc/wireguard/wg-plain.setconf

ns ip address replace "$ADDR" dev "$IFACE"
ns ip link set mtu 1420 up dev "$IFACE"

# Host /32 routes: without them replies to VPN peers go to awg0 (same subnet) and die.
sync_peer_routes() {
  local ip
  while read -r ip; do
    [[ -n "$ip" ]] || continue
    ns ip route replace "${ip}/32" dev "$IFACE"
  done < <(
    awk '
      BEGIN{IGNORECASE=1}
      /^\[Peer\]/{p=1; next}
      /^\[/{p=0}
      p && $1 ~ /^AllowedIPs/ {
        gsub(/.*= */,"");
        n=split($0, a, /[[:space:]]*,[[:space:]]*/);
        for (i=1;i<=n;i++) if (a[i] ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/32$/) {
          sub(/\/32$/,"",a[i]); print a[i]
        }
      }
    ' "$CONF_DIR/wg-plain.conf" 2>/dev/null || true
  )
}
sync_peer_routes
# non-/32 AllowedIPs (LAN behind VPN) — wg syncconf/setconf may omit these routes
awk '
  BEGIN{IGNORECASE=1}
  /^\[Peer\]/{p=1; next}
  /^\[/{p=0}
  p && $1 ~ /^AllowedIPs/ {
    gsub(/.*= */,"");
    n=split($0, a, /[[:space:]]*,[[:space:]]*/);
    for (i=1;i<=n;i++) if (a[i] ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/[0-9]+$/ && a[i] !~ /\/32$/) print a[i]
  }
' "$CONF_DIR/wg-plain.conf" 2>/dev/null | while read -r cidr; do
  [[ -n "$cidr" ]] || continue
  ns ip route replace "$cidr" dev "$IFACE" || true
done
bash /opt/tunnel-ops-host/scripts/ensure-lan-access.sh

# iptables inside netns (same as awg0 rules)
ns iptables -C INPUT -i "$IFACE" -j ACCEPT 2>/dev/null || ns iptables -A INPUT -i "$IFACE" -j ACCEPT
ns iptables -C FORWARD -i "$IFACE" -j ACCEPT 2>/dev/null || ns iptables -A FORWARD -i "$IFACE" -j ACCEPT
if [[ -n "$VPN_SUBNET" ]]; then
  ns iptables -C FORWARD -i "$IFACE" -o eth0 -s "$VPN_SUBNET" -j ACCEPT 2>/dev/null \
    || ns iptables -A FORWARD -i "$IFACE" -o eth0 -s "$VPN_SUBNET" -j ACCEPT
fi

# Snapshot for tunnel-ops (external IP / handshake) — read without nested docker.
mkdir -p "$ADMIN_DIR"
ns wg show "$IFACE" dump >"${ADMIN_DIR}/wg-plain.dump" 2>/dev/null || true

echo "wg-plain up:"
ns wg show "$IFACE"
ns ip -d link show "$IFACE" | head -6
ss -ulnp | grep -E ":${PORT}|:997" || true

# Publish UDP listen port into vpn-core bridge IP (docker does not map this port).
PUBLISH="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}/scripts/publish-wg-plain-port.sh"
if [[ -x "$PUBLISH" ]]; then
  bash "$PUBLISH" || echo "WARN: publish-wg-plain-port failed" >&2
else
  CIP="$(docker inspect -f '{{(index .NetworkSettings.Networks "bridge").IPAddress}}' "$CORE")"
  if [[ -n "$CIP" ]]; then
    iptables -t nat -C DOCKER ! -i docker0 -p udp -m udp --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}" 2>/dev/null \
      || iptables -t nat -A DOCKER ! -i docker0 -p udp -m udp --dport "$PORT" -j DNAT --to-destination "${CIP}:${PORT}"
    iptables -D DOCKER -d "${CIP}/32" ! -i docker0 -o docker0 -p udp -m udp --dport "$PORT" -j ACCEPT 2>/dev/null || true
    iptables -I DOCKER 1 -d "${CIP}/32" ! -i docker0 -o docker0 -p udp -m udp --dport "$PORT" -j ACCEPT
  fi
fi
