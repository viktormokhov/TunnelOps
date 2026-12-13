#!/bin/bash
# One-shot host prep after compose up: link repo into /opt, nDPI, watchers.
# No rsync copies — scripts/admin/sing-box stay in the clone.
# Run from repo root: sudo bash host-scripts/scripts/compose-bootstrap.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="${TUNNEL_OPS_ENTER_NODE_DIR:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
ROOT="$(cd "$ROOT" && pwd)"
HOST_DIR="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}"
MARKER="${TUNNEL_OPS_BOOTSTRAP_MARKER:-${ROOT}/sing-box/.tunnel-ops-bootstrap-v1}"
FORCE="${TUNNEL_OPS_FORCE_BOOTSTRAP:-0}"

cd "$ROOT"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env — set ADMIN_PASSWORD and SESSION_SECRET"
fi

# shellcheck disable=SC1091
set -a
source .env 2>/dev/null || true
set +a

CORE="${VPN_CORE_CONTAINER:-vpn-core}"
if ! docker ps --format '{{.Names}}' | grep -qx "$CORE"; then
  echo "ERROR: $CORE is not running."
  echo "Run: docker compose up -d --build   # then re-run this bootstrap"
  exit 1
fi

chmod +x "$ROOT"/sing-box/*.sh 2>/dev/null || true
chmod +x "$SCRIPT_DIR"/*.sh 2>/dev/null || true

if [ "$FORCE" != "1" ] && [ -f "$MARKER" ]; then
  echo "Bootstrap already done ($MARKER). Re-run: TUNNEL_OPS_FORCE_BOOTSTRAP=1 $0"
  exit 0
fi

echo "=== TunnelOPS host bootstrap (repo=$ROOT) ==="

if [ ! -x "${ROOT}/sing-box/sing-box" ]; then
  bash "$SCRIPT_DIR/download-sing-box.sh"
fi

# /opt → clone (bind via symlink; docker -v on the symlink path resolves the target)
mkdir -p "$HOST_DIR"
echo "$ROOT" >"${HOST_DIR}/REPO"
# Replace accidental real dirs (copy instead of symlink breaks amnezia/Dockerfile lookup)
for link in scripts compose; do
  path="${HOST_DIR}/${link}"
  if [ -e "$path" ] && [ ! -L "$path" ]; then
    echo "WARN: ${path} is not a symlink — replacing with link to repo"
    rm -rf "$path"
  fi
done
ln -sfn "$ROOT/host-scripts/scripts" "${HOST_DIR}/scripts"
ln -sfn "$ROOT" "${HOST_DIR}/compose"
if [ -e /opt/tunnel-ops ] && [ ! -L /opt/tunnel-ops ]; then
  echo "WARN: /opt/tunnel-ops is not a symlink — leaving in place (deploy layout)"
else
  ln -sfn "$ROOT/admin" /opt/tunnel-ops
fi
if [ -e /opt/sing-box ] && [ ! -L /opt/sing-box ]; then
  echo "WARN: /opt/sing-box is not a symlink — leaving in place (runtime data)"
else
  ln -sfn "$ROOT/sing-box" /opt/sing-box
fi
echo "linked scripts/compose under /opt/tunnel-ops-host → $ROOT"

echo "=== nDPI: build xt_ndpi for kernel $(uname -r) ==="
bash "$SCRIPT_DIR/install-ndpi.sh"

export TUNNEL_OPS_HOST_DIR="$HOST_DIR"
export TUNNEL_OPS_DIR="$ROOT/admin"
export SING_BOX_DIR="$ROOT/sing-box"
export TUNNEL_OPS_COMPOSE_DIR="$ROOT"
bash "$SCRIPT_DIR/install-deps-watcher.sh"
bash "$SCRIPT_DIR/install-clients-sync.sh" || true

echo "=== host-agent (allowlisted docker/scripts for tunnel-ops) ==="
chmod +x "$SCRIPT_DIR/to-host-agent.py" 2>/dev/null || true
if [ -d /etc/systemd/system ]; then
  unit_src="$ROOT/host-scripts/systemd/tunnel-ops-agent.service"
  if [ -f "$unit_src" ]; then
    cp -f "$unit_src" /etc/systemd/system/tunnel-ops-agent.service
    systemctl daemon-reload
    systemctl enable --now tunnel-ops-agent.service
    echo "tunnel-ops-agent.service active"
  fi
  wg_unit_src="$ROOT/host-scripts/systemd/tunnel-ops-wg-plain.service"
  if [ -f "$wg_unit_src" ]; then
    cp -f "$wg_unit_src" /etc/systemd/system/tunnel-ops-wg-plain.service
    systemctl daemon-reload
    systemctl enable --now tunnel-ops-wg-plain.service || true
    echo "tunnel-ops-wg-plain.service enabled"
  fi
fi

date -Is >"$MARKER"
echo "Bootstrap done: $MARKER"
