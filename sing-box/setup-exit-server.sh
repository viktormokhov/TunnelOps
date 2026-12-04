#!/bin/bash
# One-shot WG exit bootstrap (ручной). Предпочтительно: UI → провижининг exit.
# Required: EXIT_HOST (peer public IP). Optional: EXIT_SSH_ALIAS, EXIT_TAG, EXIT_PORT.
set -euo pipefail

EXIT_SSH_ALIAS="${EXIT_SSH_ALIAS:-exit}"
EXIT_TAG="${EXIT_TAG:-exit-wg}"
EXIT_HOST="${EXIT_HOST:?set EXIT_HOST to the exit VPS public IP}"
EXIT_PORT="${EXIT_PORT:-51820}"
VPN_SUBNET="${VPN_SUBNET:?set VPN_SUBNET from .env (client pool CIDR)}"
EXIT_TUNNEL_SUBNET="${EXIT_TUNNEL_SUBNET:?set EXIT_TUNNEL_SUBNET (exit overlay CIDR)}"
EXIT_TUNNEL_REMOTE="${EXIT_TUNNEL_REMOTE:?set EXIT_TUNNEL_REMOTE (address on exit)}"
EXIT_TUNNEL_LOCAL="${EXIT_TUNNEL_LOCAL:?set EXIT_TUNNEL_LOCAL (enter-side /32)}"

systemctl stop wg-quick@wg-exit 2>/dev/null || true
systemctl disable wg-quick@wg-exit 2>/dev/null || true
ip link del wg-exit 2>/dev/null || true

ssh -o BatchMode=yes -o ConnectTimeout=10 "$EXIT_SSH_ALIAS" 'echo exit-ssh-ok'

umask 077
if [ ! -f /opt/sing-box/wg-exit.key ]; then
  wg genkey | tee /opt/sing-box/wg-exit.key | wg pubkey > /opt/sing-box/wg-exit.pub
fi
S1_PUB=$(cat /opt/sing-box/wg-exit.pub)

S2_PUB=$(ssh "$EXIT_SSH_ALIAS" 'sudo bash -s' <<REMOTE
set -euo pipefail
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq wireguard-tools >/dev/null
echo "net.ipv4.ip_forward=1" | sudo tee /etc/sysctl.d/99-wg.conf >/dev/null
sudo sysctl -p /etc/sysctl.d/99-wg.conf >/dev/null
if [ ! -f /etc/wireguard/exit.key ]; then
  wg genkey | sudo tee /etc/wireguard/exit.key | wg pubkey | sudo tee /etc/wireguard/exit.pub >/dev/null
fi
S2_PRIV=\$(sudo cat /etc/wireguard/exit.key)
S2_PUB=\$(sudo cat /etc/wireguard/exit.pub)
IFACE=\$(ip route show default | awk '{print \$5; exit}')
sudo tee /etc/wireguard/wg0.conf >/dev/null <<CFG
[Interface]
Address = ${EXIT_TUNNEL_REMOTE}
ListenPort = ${EXIT_PORT}
PrivateKey = \${S2_PRIV}
PostUp = iptables -t nat -A POSTROUTING -s ${EXIT_TUNNEL_SUBNET} -o \${IFACE} -j MASQUERADE; iptables -A FORWARD -i wg0 -j ACCEPT; iptables -A FORWARD -o wg0 -j ACCEPT
PostDown = iptables -t nat -D POSTROUTING -s ${EXIT_TUNNEL_SUBNET} -o \${IFACE} -j MASQUERADE; iptables -D FORWARD -i wg0 -j ACCEPT; iptables -D FORWARD -o wg0 -j ACCEPT

[Peer]
PublicKey = ${S1_PUB}
AllowedIPs = ${EXIT_TUNNEL_LOCAL}, ${VPN_SUBNET}
CFG
sudo systemctl enable wg-quick@wg0
sudo systemctl restart wg-quick@wg0
echo \${S2_PUB}
REMOTE
)

echo "${S2_PUB}" > /opt/sing-box/wg-exit-peer.pub

EXIT_TAG="$EXIT_TAG" EXIT_HOST="$EXIT_HOST" EXIT_PORT="$EXIT_PORT" \
EXIT_TUNNEL_LOCAL="$EXIT_TUNNEL_LOCAL" python3 - <<'PY'
import json
import os
from pathlib import Path

s1_priv = Path("/opt/sing-box/wg-exit.key").read_text().strip()
s2_pub = Path("/opt/sing-box/wg-exit-peer.pub").read_text().strip()
tag = os.environ["EXIT_TAG"]
host = os.environ["EXIT_HOST"]
port = int(os.environ["EXIT_PORT"])
local_address = os.environ["EXIT_TUNNEL_LOCAL"]

cfg = json.loads(Path("/opt/sing-box/config.json").read_text())
out = [o for o in cfg["outbounds"] if o.get("tag") != tag]
out.append({
    "type": "wireguard",
    "tag": tag,
    "local_address": [local_address],
    "private_key": s1_priv,
    "peer_public_key": s2_pub,
    "server": host,
    "server_port": port,
    "allowed_ips": ["0.0.0.0/0", "::/0"],
    "persistent_keepalive_interval": 25,
})
cfg["outbounds"] = out
Path("/opt/sing-box/config.json").write_text(json.dumps(cfg, indent=2) + "\n")
print("config updated", tag, host)
PY

/opt/sing-box/sing-box check -c /opt/sing-box/config.json
/opt/sing-box/ensure-router.sh restart
sleep 4
docker logs sing-box-router 2>&1 | tail -6
echo DONE
