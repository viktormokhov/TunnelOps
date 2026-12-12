#!/bin/bash
# Rebuild and recreate tunnel-ops sharing vpn-core netns.
set -euo pipefail

TUNNEL_OPS_DIR="${TUNNEL_OPS_DIR:-/opt/tunnel-ops}"
SING_BOX_DIR="${SING_BOX_DIR:-/opt/sing-box}"
CORE="${VPN_CORE_CONTAINER:-vpn-core}"

if [ ! -f "${TUNNEL_OPS_DIR}/.env" ]; then
  echo "ERROR: missing ${TUNNEL_OPS_DIR}/.env"
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  echo "ERROR: container $CORE is not running"
  exit 1
fi

AGENT_DIR="${TUNNEL_OPS_AGENT_DIR:-/opt/tunnel-ops-host/run}"
AGENT_SOCK="${TUNNEL_OPS_AGENT_SOCK:-$AGENT_DIR/agent.sock}"
mkdir -p "$AGENT_DIR"
if [ ! -S "$AGENT_SOCK" ]; then
  echo "ERROR: host-agent sock missing: $AGENT_SOCK (systemctl start tunnel-ops-agent)"
  exit 1
fi

echo "building tunnel-ops:latest from ${TUNNEL_OPS_DIR} (netns=$CORE, host-agent)..."
docker build --build-arg CACHE_BUST="$(date +%s)" -t tunnel-ops:latest "${TUNNEL_OPS_DIR}"
# rm after build: long builds leave a name race if something restarts the old container
docker rm -f tunnel-ops tunnel_ops 2>/dev/null || true
docker run -d --name tunnel-ops --restart unless-stopped \
  --network "container:${CORE}" \
  --env-file "${TUNNEL_OPS_DIR}/.env" \
  -e "VPN_CORE_CONTAINER=${CORE}" \
  -e "HOST_AGENT_SOCK=/var/run/tunnel-ops-agent/agent.sock" \
  -v "${SING_BOX_DIR}:/opt/sing-box" \
  -v "${AGENT_DIR}:/var/run/tunnel-ops-agent" \
  tunnel-ops:latest

sleep 2
if ! docker ps --format '{{.Names}}' | grep -qx tunnel-ops; then
  echo "ERROR: tunnel-ops failed to start"
  docker logs tunnel-ops --tail 30 2>&1 || true
  exit 1
fi

echo "tunnel-ops recreated (network container:${CORE})"
