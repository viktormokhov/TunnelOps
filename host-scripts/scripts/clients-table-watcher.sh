#!/bin/bash
# Watch Amnezia awg volume and sync clientsTable after each change.
set -euo pipefail

AMNEZIA_DATA="${AMNEZIA_DATA_DIR:-/opt/amnezia-awg2-data}"
AWG_DIR="${AMNEZIA_DATA}/awg"
SYNC_SCRIPT="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}/scripts/sync-clients-table.sh"
LOG="${TUNNEL_OPS_CLIENTS_SYNC_LOG:-/var/log/tunnel-ops-clients-sync.log}"
INTERVAL="${TUNNEL_OPS_CLIENTS_SYNC_INTERVAL:-60}"

log() { echo "$(date -Is) clients-sync: $*" | tee -a "$LOG"; }

run_sync() {
  if [ ! -x "$SYNC_SCRIPT" ]; then
    log "ERROR: $SYNC_SCRIPT not executable"
    return 1
  fi
  "$SYNC_SCRIPT" 2>&1 | tee -a "$LOG" || log "sync failed"
}

if [ ! -d "$AWG_DIR" ]; then
  log "ERROR: $AWG_DIR not found"
  exit 1
fi

log "started (watch=$AWG_DIR interval=${INTERVAL}s)"
run_sync

if command -v inotifywait >/dev/null 2>&1; then
  log "mode=inotify"
  inotifywait -m -e close_write,moved_to,create --format '%f' "$AWG_DIR" 2>/dev/null | while read -r file; do
    case "$file" in
      clientsTable|awg0.conf)
        log "event $file -> sync"
        run_sync
        ;;
    esac
  done
else
  log "mode=poll (install inotify-tools for instant sync)"
  while true; do
    sleep "$INTERVAL"
    run_sync
  done
fi