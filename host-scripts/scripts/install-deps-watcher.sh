#!/bin/bash
# systemd unit → repo scripts (via /opt/tunnel-ops-host/scripts symlink from bootstrap).
set -euo pipefail
INSTALL_DIR="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}"
SCRIPTS="${INSTALL_DIR}/scripts"
UNIT_NAME="tunnel-ops-deps-watcher.service"

if [ ! -x "${SCRIPTS}/docker-events-watcher.sh" ] || [ ! -x "${SCRIPTS}/restart-deps.sh" ]; then
  echo "ERROR: missing scripts in ${SCRIPTS} (run compose-bootstrap.sh first)"
  exit 1
fi

touch /var/log/tunnel-ops-deps.log

cat >"/etc/systemd/system/${UNIT_NAME}" <<EOF
[Unit]
Description=TunnelOPS: recreate sing-box and admin when Amnezia restarts
After=docker.service
Wants=docker.service

[Service]
Type=simple
Environment=AMNEZIA_CONTAINER=amnezia-awg2
Environment=VPN_CORE_CONTAINER=vpn-core
Environment=TUNNEL_OPS_RESTART_DEPS_SCRIPT=${SCRIPTS}/restart-deps.sh
Environment=SING_BOX_DIR=${SING_BOX_DIR:-/opt/sing-box}
Environment=TUNNEL_OPS_DIR=${TUNNEL_OPS_DIR:-/opt/tunnel-ops}
Environment=TUNNEL_OPS_COMPOSE_DIR=${TUNNEL_OPS_COMPOSE_DIR:-${INSTALL_DIR}/compose}
ExecStart=${SCRIPTS}/docker-events-watcher.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$UNIT_NAME"
systemctl restart "$UNIT_NAME"
systemctl --no-pager status "$UNIT_NAME" || true
echo "Watcher: systemctl status ${UNIT_NAME}"
echo "Log: tail -f /var/log/tunnel-ops-deps.log"
