#!/usr/bin/env bash
# Записать amnezia start.sh на хост (bind-mount RO внутри контейнере).
set -euo pipefail
TARGET="${AMNEZIA_START_SH:-/opt/amnezia-awg2-data/start.sh}"
: "${START_SH_B64:?START_SH_B64 required}"
tmp="$(mktemp "${TARGET}.tmp.XXXXXX")"
cleanup() { rm -f "$tmp"; }
trap cleanup EXIT
printf '%s' "$START_SH_B64" | base64 -d >"$tmp"
chmod 755 "$tmp"
mv -f "$tmp" "$TARGET"
trap - EXIT
echo "wrote $TARGET"
