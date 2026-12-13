#!/bin/bash
# Always-on vpn-core netns: IP forward + keep container alive.
# Protocol plugins (Amnezia/WG) and sing-box/tunnel-ops share this network namespace.
set -euo pipefail
echo "vpn-core startup"
sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
# Admin / AdGuard VIPs appear when inbound plugins or start hooks configure them.
exec tail -f /dev/null
