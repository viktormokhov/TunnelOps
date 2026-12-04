#!/bin/bash
# Sync Amnezia clientsTable.allowedIps with awg0.conf (prevents IP collisions).
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
ADMIN_CONTAINER="${TUNNEL_OPS_CONTAINER:-tunnel-ops}"
MOD=(python3 -m app.clients.clients_table_sync)

if ! docker ps --format '{{.Names}}' | grep -qx "$AMNEZIA"; then
  echo "$(date -Is) sync-clients-table: skip, $AMNEZIA not running"
  exit 0
fi

if docker ps --format '{{.Names}}' | grep -qx "$ADMIN_CONTAINER"; then
  exec docker exec "$ADMIN_CONTAINER" "${MOD[@]}" "$@"
fi

ADMIN_DIR="${TUNNEL_OPS_DIR:-/opt/tunnel-ops}"
if [ ! -d "${ADMIN_DIR}/app" ]; then
  echo "$(date -Is) sync-clients-table: ERROR, ${ADMIN_DIR}/app not found and $ADMIN_CONTAINER not running"
  exit 1
fi

PYTHONPATH="${ADMIN_DIR}:${PYTHONPATH:-}"
export PYTHONPATH
exec "${MOD[@]}" "$@"
