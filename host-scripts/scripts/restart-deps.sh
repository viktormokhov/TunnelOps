#!/bin/bash
# Recreate sing-box-router + tunnel-ops in vpn-core netns.
set -euo pipefail

AMNEZIA="${AMNEZIA_CONTAINER:-amnezia-awg2}"
SING_BOX_DIR="${SING_BOX_DIR:-/opt/sing-box}"
TUNNEL_OPS_DIR="${TUNNEL_OPS_DIR:-/opt/tunnel-ops}"
HOST_SCRIPTS="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}/scripts"
LOG="${TUNNEL_OPS_DEPS_LOG:-/var/log/tunnel-ops-deps.log}"
LOCK="/var/run/tunnel-ops-restart-deps.lock"

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "$(date -Is) skip: another restart-deps running" >>"$LOG"
  exit 0
fi

log() { echo "$(date -Is) $*" | tee -a "$LOG"; }

CORE="${VPN_CORE_CONTAINER:-vpn-core}"
if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  log "WARN: $CORE not running, skip"
  exit 0
fi

# After Amnezia enable: wait for awg0 before ensure-wg-plain
if docker ps --format '{{.Names}}' | grep -qx "$AMNEZIA"; then
  log "restart-deps: waiting for $AMNEZIA awg0..."
  for _ in $(seq 1 30); do
    if docker exec "$AMNEZIA" ip link show awg0 >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi
sleep 2

COMPOSE_DIR="${TUNNEL_OPS_COMPOSE_DIR:-/opt/tunnel-ops-host/compose}"
USED_COMPOSE=0
if [ -f "${SING_BOX_DIR}/.tunnel-ops-bootstrap-v1" ] && [ -f "${COMPOSE_DIR}/docker-compose.yml" ]; then
  log "restart-deps: compose recreate (managed, core=$CORE)"
  if (
    cd "$COMPOSE_DIR"
    docker compose up -d --force-recreate --no-deps sing-box-router 2>>"$LOG"
    if [ -d "$TUNNEL_OPS_DIR" ] && [ -f "$TUNNEL_OPS_DIR/.env" ]; then
      if [ -f "$TUNNEL_OPS_DIR/Dockerfile" ]; then
        log "restart-deps: build tunnel-ops image from ${TUNNEL_OPS_DIR}"
        docker build -t tunnel-ops:latest "$TUNNEL_OPS_DIR" >>"$LOG" 2>&1 \
          || log "WARN: tunnel-ops build failed"
      fi
      docker compose up -d --force-recreate --no-deps tunnel-ops 2>>"$LOG"
    else
      log "restart-deps: tunnel-ops dir/env missing, skip admin"
    fi
  ); then
    USED_COMPOSE=1
  else
    log "WARN: compose recreate failed — fallback to docker run"
  fi
fi

if [ "$USED_COMPOSE" = "0" ] && ! docker ps --format '{{.Names}}' | grep -qx sing-box-router; then
  log "restart-deps: recreate sing-box-router (docker run, netns=$CORE)"
  docker rm -f sing-box-router 2>/dev/null || true
  docker run -d --name sing-box-router --restart unless-stopped \
    --network "container:${CORE}" \
    --cap-add NET_ADMIN --cap-add NET_RAW \
    --device /dev/net/tun:/dev/net/tun \
    -v "${SING_BOX_DIR}:/opt/sing-box:ro" \
    ubuntu:24.04 \
    /bin/bash -c 'export DEBIAN_FRONTEND=noninteractive; dpkg --configure -a >/dev/null 2>&1 || true; apt-get update -qq; apt-get install -y -qq --fix-broken iproute2 iptables kmod ca-certificates >/dev/null; exec /bin/bash /opt/sing-box/start.sh'
fi

if [ "$USED_COMPOSE" = "0" ] && ! docker ps --format '{{.Names}}' | grep -qx tunnel-ops; then
  if [ -x "${HOST_SCRIPTS}/recreate-tunnel-ops.sh" ] && [ -f "$TUNNEL_OPS_DIR/.env" ]; then
    log "restart-deps: recreate tunnel-ops"
    VPN_CORE_CONTAINER="$CORE" bash "${HOST_SCRIPTS}/recreate-tunnel-ops.sh" >>"$LOG" 2>&1 \
      || log "WARN: recreate-tunnel-ops failed"
  else
    log "restart-deps: tunnel-ops dir/env missing, skip admin"
  fi
fi

APID="$(docker inspect tunnel-ops --format '{{.State.Pid}}' 2>/dev/null || echo 0)"
BPID="$(docker inspect "$CORE" --format '{{.State.Pid}}' 2>/dev/null || echo 0)"
if [ "$APID" != "0" ] && [ -n "$APID" ] && [ "$BPID" != "0" ]; then
  ANS="$(readlink "/proc/${APID}/ns/net" 2>/dev/null || echo missing)"
  BNS="$(readlink "/proc/${BPID}/ns/net" 2>/dev/null || echo missing)"
  log "netns admin=${ANS} core=${BNS} ($CORE)"
fi

if [ -x "${HOST_SCRIPTS}/ensure-wg-plain.sh" ]; then
  log "restart-deps: ensure-wg-plain (+ publish port)"
  bash "${HOST_SCRIPTS}/ensure-wg-plain.sh" >>"$LOG" 2>&1 || log "WARN: ensure-wg-plain failed"
fi

if [ -x "${HOST_SCRIPTS}/install-ndpi.sh" ]; then
  log "restart-deps: ensure xt_ndpi for $(uname -r)"
  bash "${HOST_SCRIPTS}/install-ndpi.sh" >>"$LOG" 2>&1 || log "WARN: install-ndpi failed"
fi

log "restart-deps: done"
