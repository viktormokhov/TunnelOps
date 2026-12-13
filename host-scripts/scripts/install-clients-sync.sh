#!/bin/bash
# systemd + cron → repo scripts (via /opt/tunnel-ops-host/scripts symlink).
set -euo pipefail
INSTALL_DIR="${TUNNEL_OPS_HOST_DIR:-/opt/tunnel-ops-host}"
SCRIPTS="${INSTALL_DIR}/scripts"
UNIT_NAME="tunnel-ops-clients-sync.service"
CRON_TAG="tunnel-ops-sync-clients-table"

if [ ! -x "${SCRIPTS}/clients-table-watcher.sh" ] || [ ! -x "${SCRIPTS}/sync-clients-table.sh" ]; then
  echo "ERROR: missing scripts in ${SCRIPTS} (run compose-bootstrap.sh first)"
  exit 1
fi

touch /var/log/tunnel-ops-clients-sync.log

if ! command -v inotifywait >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    apt-get install -y -qq inotify-tools 2>/dev/null || true
  fi
fi

cat >"/etc/systemd/system/${UNIT_NAME}" <<EOF
[Unit]
Description=TunnelOPS: sync Amnezia clientsTable with awg0.conf
After=docker.service
Wants=docker.service

[Service]
Type=simple
Environment=AMNEZIA_CONTAINER=amnezia-awg2
Environment=AMNEZIA_DATA_DIR=/opt/amnezia-awg2-data
Environment=TUNNEL_OPS_HOST_DIR=${INSTALL_DIR}
Environment=TUNNEL_OPS_DIR=${TUNNEL_OPS_DIR:-/opt/tunnel-ops}
Environment=TUNNEL_OPS_CLIENTS_SYNC_LOG=/var/log/tunnel-ops-clients-sync.log
Environment=TUNNEL_OPS_CLIENTS_SYNC_INTERVAL=60
ExecStart=${SCRIPTS}/clients-table-watcher.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$UNIT_NAME"
systemctl restart "$UNIT_NAME"

if command -v crontab >/dev/null 2>&1; then
  (
    crontab -l 2>/dev/null | grep -v "$CRON_TAG" || true
    echo "* * * * * ${SCRIPTS}/sync-clients-table.sh >> /var/log/tunnel-ops-clients-sync.log 2>&1 # ${CRON_TAG}"
  ) | crontab -
else
  echo "WARN: crontab not installed — clients-sync cron skipped (systemd unit is enough)"
fi

systemctl --no-pager status "$UNIT_NAME" || true
echo "Watcher: systemctl status ${UNIT_NAME}"
echo "Log: tail -f /var/log/tunnel-ops-clients-sync.log"
