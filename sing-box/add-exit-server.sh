#!/bin/bash
# Usage after second server is ready:
#   /opt/sing-box/add-exit-server.sh <WG_PRIVATE_KEY> <WG_PEER_PUBLIC_KEY> <WG_ENDPOINT_IP> <WG_ENDPOINT_PORT> <WG_ALLOWED_IPS> [TAG]
set -euo pipefail

if [ "$#" -lt 5 ]; then
  echo "Usage: $0 <private_key> <peer_public_key> <endpoint_ip> <endpoint_port> <allowed_ips> [tag]"
  exit 1
fi

PRIV="$1"
PUB="$2"
ENDPOINT="$3"
PORT="$4"
ALLOWED="$5"
TAG="${6:-exit-wg}"
LOCAL_ADDRESS="${EXIT_TUNNEL_LOCAL_ADDRESS:?set EXIT_TUNNEL_LOCAL_ADDRESS (enter-side tunnel /32)}"

python3 - <<PY
import json
from pathlib import Path

cfg_path = Path("/opt/sing-box/config.json")
cfg = json.loads(cfg_path.read_text())
tag = "$TAG"

outbounds = [o for o in cfg.get("outbounds", []) if o.get("tag") != tag]
outbounds.append({
    "type": "wireguard",
    "tag": tag,
    "local_address": ["$LOCAL_ADDRESS"],
    "private_key": "$PRIV",
    "peer_public_key": "$PUB",
    "server": "$ENDPOINT",
    "server_port": int("$PORT"),
    "allowed_ips": "$ALLOWED".split(","),
})
cfg["outbounds"] = outbounds
cfg_path.write_text(json.dumps(cfg, indent=2))
print(f"Updated sing-box outbound tag={tag}")
PY

/opt/sing-box/ensure-router.sh restart
echo "Done. Tunnel traffic will exit via second server."
