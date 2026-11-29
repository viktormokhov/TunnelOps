#!/bin/bash
set -euo pipefail

VPN_SUBNET="${VPN_SUBNET:-}"
ADMIN_VIP="${ADMIN_VIP:-}"
ADGUARD_VIP="${ADGUARD_VIP:-}"
ADGUARD_REAL="${ADGUARD_REAL:-}"

echo "Container startup"
awg-quick down /opt/amnezia/awg/awg0.conf 2>/dev/null || true
awg-quick down /opt/amnezia/awg/awg-exit.conf 2>/dev/null || true
awg-quick down /opt/amnezia/awg/awg-exit-alt.conf 2>/dev/null || true 2>/dev/null || true
if [ -f /opt/amnezia/awg/awg0.conf ]; then awg-quick up /opt/amnezia/awg/awg0.conf; fi
if [ -f /opt/amnezia/awg/awg-exit.conf ]; then awg-quick up /opt/amnezia/awg/awg-exit.conf; fi
if [ -f /opt/amnezia/awg/awg-exit-alt.conf ]; then awg-quick up /opt/amnezia/awg/awg-exit-alt.conf; fi
if [ -z "$VPN_SUBNET" ] && [ -f /opt/amnezia/awg/awg0.conf ]; then
  VPN_SUBNET="$(sed -n 's/^Address[[:space:]]*=[[:space:]]*//p' /opt/amnezia/awg/awg0.conf | head -1 | tr -d ' ')"
fi
if [ -n "$ADMIN_VIP" ]; then
  ip addr add "${ADMIN_VIP}/32" dev awg0 2>/dev/null || true
fi
iptables -C INPUT -i awg0 -j ACCEPT 2>/dev/null || iptables -A INPUT -i awg0 -j ACCEPT
iptables -C INPUT -i awg-exit-alt -j ACCEPT 2>/dev/null || iptables -A INPUT -i awg-exit-alt -j ACCEPT
iptables -C INPUT -i awg-exit -j ACCEPT 2>/dev/null || iptables -A INPUT -i awg-exit -j ACCEPT
iptables -C FORWARD -i awg0 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i awg0 -j ACCEPT
iptables -C FORWARD -i awg-exit-alt -j ACCEPT 2>/dev/null || iptables -A FORWARD -i awg-exit-alt -j ACCEPT
iptables -C FORWARD -i awg-exit -j ACCEPT 2>/dev/null || iptables -A FORWARD -i awg-exit -j ACCEPT
if [ -n "$VPN_SUBNET" ]; then
  iptables -C FORWARD -i awg0 -o eth0 -s "$VPN_SUBNET" -j ACCEPT 2>/dev/null || iptables -A FORWARD -i awg0 -o eth0 -s "$VPN_SUBNET" -j ACCEPT
fi
iptables -C FORWARD -m state --state ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || iptables -A FORWARD -m state --state ESTABLISHED,RELATED -j ACCEPT
if [ -n "$VPN_SUBNET" ]; then
  iptables -t nat -C POSTROUTING -s "$VPN_SUBNET" -o eth0 -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s "$VPN_SUBNET" -o eth0 -j MASQUERADE
fi
# --- rkn-adguard-ui ---
if [ -n "$ADGUARD_VIP" ]; then
  ip addr add "${ADGUARD_VIP}/32" dev awg0 2>/dev/null || true
fi
if [ -n "$ADGUARD_VIP" ] && [ -n "$ADGUARD_REAL" ]; then
  iptables -t nat -A PREROUTING -i awg0 -d "${ADGUARD_VIP}/32" -p tcp --dport 3000 -j DNAT --to-destination "${ADGUARD_REAL}:3000" 2>/dev/null || true
  iptables -t nat -A OUTPUT -d "${ADGUARD_VIP}/32" -p tcp --dport 3000 -j DNAT --to-destination "${ADGUARD_REAL}:3000" 2>/dev/null || true
  iptables -A FORWARD -d "${ADGUARD_REAL}/32" -p tcp --dport 3000 -j ACCEPT 2>/dev/null || true
  iptables -t nat -C POSTROUTING -d "${ADGUARD_REAL}/32" -p tcp --dport 3000 -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -d "${ADGUARD_REAL}/32" -p tcp --dport 3000 -j MASQUERADE
  iptables -t nat -C POSTROUTING -d "${ADGUARD_REAL}/32" -p udp --dport 53 -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -d "${ADGUARD_REAL}/32" -p udp --dport 53 -j MASQUERADE
  iptables -t nat -C PREROUTING -i awg0 -d "${ADGUARD_VIP}/32" -p udp --dport 53 -j DNAT --to-destination "${ADGUARD_REAL}:53" 2>/dev/null || iptables -t nat -A PREROUTING -i awg0 -d "${ADGUARD_VIP}/32" -p udp --dport 53 -j DNAT --to-destination "${ADGUARD_REAL}:53"
fi
# caddy->npm via wg-plain
iptables -C FORWARD -i eth0 -o wg-plain -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -i eth0 -o wg-plain -j ACCEPT
iptables -C FORWARD -i wg-plain -o eth0 -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -i wg-plain -o eth0 -j ACCEPT
iptables -t nat -C POSTROUTING -o wg-plain -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -o wg-plain -j MASQUERADE


# --- home-lan / wg-plain (ACL applied by admin access-policy.sh) ---
ip link delete wg-plain 2>/dev/null || true
if [ -f /opt/amnezia/awg/wg-plain.conf ]; then wg-quick up /opt/amnezia/awg/wg-plain.conf; fi
if [ -f /opt/amnezia/awg/access-policy.sh ]; then
  sh /opt/amnezia/awg/access-policy.sh || true
elif [ -f /opt/sing-box/admin/access-policy.sh ]; then
  sh /opt/sing-box/admin/access-policy.sh || true
fi
# --- end home-lan ---
# --- tunnel-ops-exit ---
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  [ -f "$_conf" ] && awg-quick down "$_conf" 2>/dev/null || true
done
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  [ -f "$_conf" ] && awg-quick up "$_conf"
done
if [ -n "$ADMIN_VIP" ]; then
  ip addr add "${ADMIN_VIP}/32" dev awg0 2>/dev/null || true
fi
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  _iface=$(basename "$_conf" .conf)
  iptables -C INPUT -i "$_iface" -j ACCEPT 2>/dev/null || iptables -A INPUT -i "$_iface" -j ACCEPT
  iptables -C FORWARD -i "$_iface" -j ACCEPT 2>/dev/null || iptables -A FORWARD -i "$_iface" -j ACCEPT
done
# --- end tunnel-ops-exit ---
tail -f /dev/null