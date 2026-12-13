#!/usr/bin/env bash
# Read-only host OS + apt cache status (no apt-get update).
set -euo pipefail

# shellcheck disable=SC1091
. /etc/os-release 2>/dev/null || true
echo "os=${PRETTY_NAME:-unknown}"
echo "kernel=$(uname -r 2>/dev/null || echo unknown)"

uptime_sec="$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0)"
echo "uptime_sec=${uptime_sec:-0}"

if [[ -f /var/run/reboot-required ]]; then
  echo "reboot_required=1"
else
  echo "reboot_required=0"
fi

stamp=""
for f in /var/lib/apt/periodic/update-success-stamp /var/cache/apt/pkgcache.bin; do
  if [[ -f "$f" ]]; then
    stamp="$f"
    break
  fi
done
if [[ -n "$stamp" ]]; then
  now="$(date +%s)"
  mtime="$(stat -c %Y "$stamp" 2>/dev/null || echo 0)"
  echo "apt_cache_age_sec=$((now - mtime))"
else
  echo "apt_cache_age_sec=-1"
fi

# Only packages apt upgrade would install (excludes Ubuntu phased holds).
mapfile -t pkgs < <(
  apt-get -s -o Debug::NoLocking=1 upgrade 2>/dev/null \
    | awk '/^Inst / {print $2}' \
    | head -n 20 \
    || true
)
echo "upgradable=${#pkgs[@]}"
if ((${#pkgs[@]} > 0)); then
  IFS=,
  echo "packages=${pkgs[*]}"
  unset IFS
else
  echo "packages="
fi
echo "ok=1"
