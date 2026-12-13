#!/bin/bash
# Apply / show plain WireGuard wg-plain INSIDE vpn-core netns via helper container.
# Uses host wg binary + libs (amnezia's /usr/bin/wg is awg and can't manage type wireguard).
set -euo pipefail
CORE="${VPN_CORE_CONTAINER:-vpn-core}"
IFACE="wg-plain"
SING_BOX_DIR="${SING_BOX_DIR:-/opt/sing-box}"
PROTOCOLS_JSON="${PROTOCOLS_JSON:-${SING_BOX_DIR}/admin/protocols.json}"
CONF_DIR="${AMNEZIA_AWG_DIR:-}"
if [ -z "$CONF_DIR" ]; then
  for cand in \
    /opt/tunnel-ops-host/compose/amnezia/awg \
    /opt/amnezia-awg2-data/awg \
    /opt/amnezia/awg
  do
    if [ -f "${cand}/wg-plain.key" ] || [ -f "${cand}/wg-plain.conf" ]; then
      CONF_DIR="$cand"
      break
    fi
  done
fi
CONF_DIR="${CONF_DIR:-/opt/amnezia-awg2-data/awg}"
PORT="${WG_PLAIN_PORT:-}"
if [ -z "$PORT" ] && [ -f "$PROTOCOLS_JSON" ]; then
  PORT="$(tr -d '\n' <"$PROTOCOLS_JSON" | sed -n 's/.*"wireguard"[[:space:]]*:[[:space:]]*{\([^}]*\)}.*/\1/p' | sed -n 's/.*"listen_port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -1)"
fi
PORT="${PORT:-995}"
CMD="${1:-apply}"
DUMP_PATH="${SING_BOX_DIR}/admin/wg-plain.dump"

run_wg() {
  docker run --rm \
    --network "container:${CORE}" \
    --cap-add NET_ADMIN \
    -v "${CONF_DIR}:${CONF_DIR}:ro" \
    -v /usr/bin/wg:/usr/bin/wg:ro \
    -v /lib/x86_64-linux-gnu:/lib/x86_64-linux-gnu:ro \
    -v /lib64:/lib64:ro \
    ubuntu:24.04 \
    "$@"
}

write_plain_dump() {
  mkdir -p "$(dirname "$DUMP_PATH")"
  # Kernel WG in amnezia netns; container awg cannot dump it.
  local pid; pid="$(docker inspect -f "{{.State.Pid}}" "$CORE" 2>/dev/null || true)"
  if [[ -n "$pid" && "$pid" != "0" ]]; then
    nsenter -t "$pid" -n wg show "$IFACE" dump >"$DUMP_PATH" 2>/dev/null || true
  fi
}

flush_stale_wg_plain_routes() {
  # Drop /32 host routes via wg-plain that are NOT in the current conf.
  # Otherwise recycled Amnezia IPs stay stuck on wg-plain and clients lose internet.
  local wanted
  wanted="$(
    awk '
      BEGIN{IGNORECASE=1}
      /^\[Peer\]/{p=1; next}
      /^\[/{p=0}
      p && $1 ~ /^AllowedIPs/ {
        gsub(/.*= */,"");
        n=split($0, a, /[[:space:]]*,[[:space:]]*/);
        for (i=1;i<=n;i++) if (a[i] ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/32$/) {
          sub(/\/32$/,"",a[i]); print a[i]
        }
      }
    ' "$CONF_DIR/wg-plain.conf" 2>/dev/null | sort -u
  )"
  docker exec "$CORE" sh -c "ip route show" 2>/dev/null | awk '
    /dev wg-plain/ && $1 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ {print $1}
  ' | while read -r ip; do
    [[ -n "$ip" ]] || continue
    if ! printf '%s\n' "$wanted" | grep -qx "$ip"; then
      docker exec "$CORE" ip route del "$ip" dev "$IFACE" 2>/dev/null || true
    fi
  done
}

case "$CMD" in
  apply)
    if ! docker exec "$CORE" ip link show "$IFACE" >/dev/null 2>&1; then
      exec bash /opt/tunnel-ops-host/scripts/ensure-wg-plain.sh
    fi
    # Recreate iface if listen port drifted (broken syncconf leaves random port).
    LIVE_PORT="$(run_wg wg show "$IFACE" listen-port 2>/dev/null || true)"
    if [[ "$LIVE_PORT" != "$PORT" ]]; then
      echo "wg-plain listen-port=$LIVE_PORT (want $PORT) — recreating" >&2
      exec bash /opt/tunnel-ops-host/scripts/ensure-wg-plain.sh
    fi
    # Temp file on host /tmp (helper must mount host /tmp).
    TMP_HOST="$(mktemp /tmp/wg-plain-sync.XXXXXX)"
    {
      echo "[Interface]"
      echo "PrivateKey = $(cat "$CONF_DIR/wg-plain.key")"
      echo "ListenPort = $PORT"
      awk 'BEGIN{p=0} /^\[Peer\]/{p=1} p{print}' "$CONF_DIR/wg-plain.conf"
    } >"$TMP_HOST"
    docker run --rm \
      --network "container:${CORE}" \
      --cap-add NET_ADMIN \
      -v "${TMP_HOST}:/tmp/wg-plain-sync.conf:ro" \
      -v /usr/bin/wg:/usr/bin/wg:ro \
      -v /lib/x86_64-linux-gnu:/lib/x86_64-linux-gnu:ro \
      -v /lib64:/lib64:ro \
      ubuntu:24.04 \
      wg syncconf "$IFACE" /tmp/wg-plain-sync.conf
    rm -f "$TMP_HOST"

    flush_stale_wg_plain_routes

    # Prefer wg-plain over awg0 only for peers that actually live on wg-plain.
    awk '
      BEGIN{IGNORECASE=1}
      /^\[Peer\]/{p=1; next}
      /^\[/{p=0}
      p && $1 ~ /^AllowedIPs/ {
        gsub(/.*= */,"");
        n=split($0, a, /[[:space:]]*,[[:space:]]*/);
        for (i=1;i<=n;i++) if (a[i] ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/32$/) {
          sub(/\/32$/,"",a[i]); print a[i]
        }
      }
    ' "$CONF_DIR/wg-plain.conf" 2>/dev/null | while read -r ip; do
      [[ -n "$ip" ]] || continue
      docker exec "$CORE" ip route replace "${ip}/32" dev "$IFACE" || true
    done
    # non-/32 AllowedIPs (LAN behind VPN) — syncconf may omit these routes
    awk '
      BEGIN{IGNORECASE=1}
      /^\[Peer\]/{p=1; next}
      /^\[/{p=0}
      p && $1 ~ /^AllowedIPs/ {
        gsub(/.*= */,"");
        n=split($0, a, /[[:space:]]*,[[:space:]]*/);
        for (i=1;i<=n;i++) if (a[i] ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/[0-9]+$/ && a[i] !~ /\/32$/) print a[i]
      }
    ' "$CONF_DIR/wg-plain.conf" 2>/dev/null | while read -r cidr; do
      [[ -n "$cidr" ]] || continue
      docker exec "$CORE" ip route replace "$cidr" dev "$IFACE" || true
    done
    bash /opt/tunnel-ops-host/scripts/ensure-lan-access.sh || true
    write_plain_dump
    ;;
  show)
    run_wg wg show "$IFACE" "${@:2}"
    ;;
  dump)
    bash /opt/tunnel-ops-host/scripts/ensure-lan-access.sh || true
    write_plain_dump
    run_wg wg show "$IFACE" dump
    ;;
  status)
    bash /opt/tunnel-ops-host/scripts/ensure-lan-access.sh || true
    write_plain_dump
    ;;
  *)
    echo "usage: $0 apply|show|dump|status" >&2
    exit 2
    ;;
esac
