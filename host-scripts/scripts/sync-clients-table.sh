#!/bin/bash
# Sync Amnezia clientsTable.allowedIps with awg0.conf (prevents IP collisions).
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
ADMIN_CONTAINER="${TUNNEL_OPS_CONTAINER:-tunnel-ops}"

if ! docker ps --format '{{.Names}}' | grep -qx "$AMNEZIA"; then
  echo "$(date -Is) sync-clients-table: skip, $AMNEZIA not running"
  exit 0
fi

if docker ps --format '{{.Names}}' | grep -qx "$ADMIN_CONTAINER"; then
  exec docker exec "$ADMIN_CONTAINER" python3 /app/scripts/sync_clients_table.py "$@"
fi

ADMIN_DIR="${TUNNEL_OPS_DIR:-/opt/tunnel-ops}"
PY="${ADMIN_DIR}/scripts/sync_clients_table.py"
if [ ! -f "$PY" ]; then
  echo "$(date -Is) sync-clients-table: ERROR, $PY not found and $ADMIN_CONTAINER not running"
  exit 1
fi

PYTHONPATH="${ADMIN_DIR}:${PYTHONPATH:-}"
export PYTHONPATH
exec python3 "$PY" "$@"