#!/bin/bash
# Recreate sing-box-router. Packages install once (cached in container FS);
# later docker restarts / process reloads skip apt.
set -euo pipefail
python3 /opt/sing-box/inject-youtube-spoof.py || true
docker rm -f sing-box-router 2>/dev/null || true
docker run -d --name sing-box-router --restart unless-stopped \
  --network container:amnezia-awg2 \
  --cap-add NET_ADMIN --cap-add NET_RAW --device /dev/net/tun \
  -v /opt/sing-box:/opt/sing-box:ro \
  --entrypoint /bin/bash \
  ubuntu:24.04 -c '
    set -e
    export DEBIAN_FRONTEND=noninteractive
    if ! command -v ip >/dev/null 2>&1 || ! command -v iptables >/dev/null 2>&1; then
      apt-get update -qq
      apt-get install -y -qq iproute2 iptables kmod ca-certificates >/dev/null
    fi
    exec /bin/bash /opt/sing-box/start.sh
  '
