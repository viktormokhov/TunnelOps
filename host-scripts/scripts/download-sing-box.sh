#!/usr/bin/env bash
# Download sing-box binary into ./sing-box/sing-box (linux amd64).
# Skip if already present (same version), unless SING_BOX_FORCE=1.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VER="${SING_BOX_VERSION:-1.14.6}"
ARCH="${SING_BOX_ARCH:-linux-amd64}"
DEST="${ROOT}/sing-box/sing-box"
URL="https://github.com/SagerNet/sing-box/releases/download/v${VER}/sing-box-${VER}-${ARCH}.tar.gz"

if [ "${SING_BOX_FORCE:-0}" != "1" ] && [ -x "$DEST" ]; then
  cur="$("$DEST" version 2>/dev/null | head -1 || true)"
  if echo "$cur" | grep -q "version ${VER}"; then
    echo "sing-box ${VER} already at ${DEST}"
    exit 0
  fi
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $URL"
curl -fsSL "$URL" -o "$TMP/sb.tgz"
tar -xzf "$TMP/sb.tgz" -C "$TMP"
BIN="$(find "$TMP" -type f -name sing-box | head -n1)"
install -m 755 "$BIN" "$DEST"
"$DEST" version
