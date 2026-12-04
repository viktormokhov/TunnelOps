#!/bin/bash
# После clone: env + runtime из *.example (не затирает уже существующие файлы).
set -euo pipefail
cd "$(dirname "$0")"

copy_if_missing() {
  local src="$1" dst="$2"
  if [ -e "$dst" ]; then
    echo "skip  $dst"
    return
  fi
  if [ ! -f "$src" ]; then
    echo "WARN: missing $src" >&2
    return 1
  fi
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
  echo "ok    $dst"
}

copy_if_missing .env.example .env
copy_if_missing admin/.env.example admin/.env

copy_if_missing sing-box/config.json.example sing-box/config.json
copy_if_missing sing-box/admin/routing.json.example sing-box/admin/routing.json
copy_if_missing sing-box/admin/clients.json.example sing-box/admin/clients.json
copy_if_missing sing-box/admin/protocols.json.example sing-box/admin/protocols.json
copy_if_missing sing-box/admin/geo-blocked-domains.txt.example sing-box/admin/geo-blocked-domains.txt
copy_if_missing adguard/conf/AdGuardHome.yaml.example adguard/conf/AdGuardHome.yaml

mkdir -p amnezia/awg adguard/work

echo
echo "Дальше (или одной командой: sudo bash install.sh):"
echo "  1. правь ADMIN_PASSWORD и SESSION_SECRET в .env и admin/.env"
echo "  2. bash host-scripts/scripts/download-sing-box.sh   # до compose (бинарь в ./sing-box)"
echo "  3. docker compose up -d --build"
echo "  4. sudo bash host-scripts/scripts/compose-bootstrap.sh   # /opt→клон, nDPI, watchers"
