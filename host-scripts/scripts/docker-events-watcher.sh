#!/bin/bash
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
SCRIPT="${TUNNEL_OPS_RESTART_DEPS_SCRIPT:-/opt/tunnel-ops-host/scripts/restart-deps.sh}"
LOG="${TUNNEL_OPS_DEPS_LOG:-/var/log/tunnel-ops-deps.log}"

log() { echo "$(date -Is) watcher: $*" | tee -a "$LOG"; }

if [ ! -x "$SCRIPT" ]; then
  log "ERROR: $SCRIPT not executable"
  exit 1
fi

log "started (container=$AMNEZIA)"
"$SCRIPT" || log "initial restart-deps failed"

docker events \
  --filter "container=${AMNEZIA}" \
  --filter event=start \
  --format '{{.Time}} {{.Action}}' | while read -r _ action; do
    [ "$action" = "start" ] || continue
    log "event start -> restart-deps"
    "$SCRIPT" || log "restart-deps failed"
  done