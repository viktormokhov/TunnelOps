#!/usr/bin/env bash
# Обновить sing-box / AdGuard / tunnel-ops (Python+React). phase: all|pull|apply.
set -euo pipefail

TARGET="${1:-}"
VERSION="${2:-}"
PHASE="${3:-all}"

log() { echo "$*"; }

github_latest_tag() {
  local repo="$1"
  curl -fsSL "https://api.github.com/repos/${repo}/releases/latest" \
    | python3 -c 'import sys, json; print(json.load(sys.stdin)["tag_name"].lstrip("v"))'
}

parse_stack_versions() {
  # VERSION: "Python 3.15.1 · React 19.2.1", "3.15.1", or empty → fetch.
  PY_VER=""
  RE_VER=""
  if [[ "$VERSION" =~ Python[[:space:]]+([0-9]+(\.[0-9]+){1,3}) ]]; then
    PY_VER="${BASH_REMATCH[1]}"
  fi
  if [[ "$VERSION" =~ React[[:space:]]+([0-9]+(\.[0-9]+){1,3}) ]]; then
    RE_VER="${BASH_REMATCH[1]}"
  fi
  if [[ -z "$PY_VER" && "$VERSION" =~ ^v?[0-9]+(\.[0-9]+){1,3}$ ]]; then
    if [[ "$TARGET" == "python" ]]; then
      PY_VER="${VERSION#v}"
    elif [[ "$TARGET" == "react" ]]; then
      RE_VER="${VERSION#v}"
    fi
  fi
  if [[ "$TARGET" == "python" || "$TARGET" == "tunnel-ops" || "$TARGET" == "tunnel_ops" ]]; then
    if [[ -z "$PY_VER" ]]; then
      PY_VER="$(github_latest_tag python/cpython)"
    fi
  fi
  if [[ "$TARGET" == "react" || "$TARGET" == "tunnel-ops" || "$TARGET" == "tunnel_ops" ]]; then
    if [[ -z "$RE_VER" ]]; then
      RE_VER="$(github_latest_tag facebook/react)"
    fi
  fi
}

patch_dockerfile_python() {
  local file="$1" ver="$2"
  [[ -f "$file" ]] || return 0
  python3 - "$file" "$ver" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
ver = sys.argv[2].lstrip("v")
text = path.read_text(encoding="utf-8")
new, n = re.subn(
    r"(?m)^FROM\s+python:\S+",
    f"FROM python:{ver}-slim",
    text,
    count=1,
)
if n:
    path.write_text(new, encoding="utf-8")
    print(f"Dockerfile → python:{ver}-slim")
else:
    print("WARN: FROM python:… not found in Dockerfile")
PY
}

patch_package_react() {
  local dir="$1" ver="$2"
  local pkg="$dir/package.json"
  [[ -f "$pkg" ]] || return 0
  # @types/* versions ≠ react versions (e.g. react 19.3.1, @types/react-dom 19.2.x).
  python3 - "$pkg" "$ver" <<'PY'
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
ver = sys.argv[2].lstrip("v")
major = ver.split(".", 1)[0]
data = json.loads(path.read_text(encoding="utf-8"))
for section in ("dependencies", "devDependencies"):
    block = data.get(section) or {}
    for key in ("react", "react-dom"):
        if key not in block:
            continue
        cur = str(block[key])
        prefix = cur[0] if cur[:1] in "^~" else ""
        block[key] = f"{prefix}{ver}"
    for key in ("@types/react", "@types/react-dom"):
        if key not in block:
            continue
        cur = str(block[key])
        prefix = cur[0] if cur[:1] in "^~" else ""
        block[key] = f"{prefix}{major}"
    data[section] = block
path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"package.json → react {ver} (types ^{major})")
PY
  if command -v npm >/dev/null 2>&1; then
    (cd "$dir" && npm install --package-lock-only --no-audit --no-fund >/dev/null)
    log "package-lock refreshed"
  else
    log "npm missing on host — refreshing lock via node container"
    docker run --rm \
      -v "$dir:/w" -w /w \
      node:22-bookworm-slim \
      npm install --package-lock-only --no-audit --no-fund >/dev/null
    log "package-lock refreshed"
  fi
}

update_sing_box() {
  local ver="${VERSION#v}"
  # strip non-version if UI sent a label
  if [[ ! "$ver" =~ ^[0-9] ]]; then
    ver=""
  fi
  if [[ -z "$ver" ]]; then
    ver="$(github_latest_tag SagerNet/sing-box)"
  fi
  local arch="${SING_BOX_ARCH:-linux-amd64}"
  local dest="${SING_BOX_DEST:-/opt/sing-box/sing-box}"
  local url="https://github.com/SagerNet/sing-box/releases/download/v${ver}/sing-box-${ver}-${arch}.tar.gz"

  if [[ "$PHASE" == "all" || "$PHASE" == "pull" ]]; then
    log "STEP:download"
    local tmp
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    log "Downloading sing-box ${ver}"
    curl -fsSL "$url" -o "$tmp/sb.tgz"
    tar -xzf "$tmp/sb.tgz" -C "$tmp"
    local bin
    bin="$(find "$tmp" -type f -name sing-box | head -n1)"
    if [[ -z "$bin" ]]; then
      log "FAIL: sing-box binary missing in archive"
      exit 1
    fi
    install -m 755 "$bin" "$dest"
    "$dest" version
    log "STEP:download_done"
  fi

  if [[ "$PHASE" == "all" || "$PHASE" == "apply" ]]; then
    log "STEP:restart"
    docker restart sing-box-router
    log "sing-box updated to ${ver}"
    log "STEP:done"
  fi
}

update_adguard() {
  local dir="${ADGUARD_COMPOSE_DIR:-/opt/adguardhome}"
  if [[ ! -f "$dir/docker-compose.yml" ]]; then
    log "FAIL: missing $dir/docker-compose.yml"
    exit 1
  fi
  cd "$dir"

  if [[ "$PHASE" == "all" || "$PHASE" == "pull" ]]; then
    log "STEP:pull"
    log "Pulling adguard/adguardhome:latest"
    docker compose pull
    log "STEP:pull_done"
  fi

  if [[ "$PHASE" == "all" || "$PHASE" == "apply" ]]; then
    log "STEP:recreate"
    if ! docker compose up -d --force-recreate; then
      log "compose up failed — recreate by name"
      docker rm -f adguardhome >/dev/null 2>&1 || true
      docker compose up -d
    fi
    log "adguardhome updated"
    log "STEP:done"
  fi
}

update_tunnel_ops() {
  local root="${TUNNEL_OPS_DIR:-/opt/tunnel-ops}"
  local git_admin="${TUNNEL_OPS_GIT_ADMIN:-/home/deploy/TunnelOps/admin}"
  local recreate="${TUNNEL_OPS_RECREATE:-/opt/tunnel-ops-host/scripts/recreate-tunnel-ops.sh}"

  parse_stack_versions
  local do_py=0 do_re=0
  case "$TARGET" in
    python) do_py=1 ;;
    react) do_re=1 ;;
    *) do_py=1; do_re=1 ;;
  esac
  log "stack targets:$([[ $do_py -eq 1 ]] && echo " Python ${PY_VER}")$([[ $do_re -eq 1 ]] && echo " React ${RE_VER}")"

  if [[ "$PHASE" == "all" || "$PHASE" == "pull" ]]; then
    log "STEP:deps"
    for base in "$root" "$git_admin"; do
      [[ -d "$base" ]] || continue
      if [[ $do_py -eq 1 && -n "$PY_VER" ]]; then
        patch_dockerfile_python "$base/Dockerfile" "$PY_VER"
      fi
      if [[ $do_re -eq 1 && -n "$RE_VER" && -f "$base/web/package.json" ]]; then
        patch_package_react "$base/web" "$RE_VER"
      fi
    done
    log "STEP:deps_done"
  fi

  if [[ "$PHASE" == "all" || "$PHASE" == "apply" ]]; then
    log "STEP:recreate"
    if [[ ! -x "$recreate" ]]; then
      log "FAIL: missing $recreate"
      exit 1
    fi
    # Background: recreate kills this API container mid-request.
    nohup env TUNNEL_OPS_DIR="$root" bash "$recreate" \
      >/tmp/tunnel-ops-recreate.log 2>&1 &
    echo $! >/tmp/tunnel-ops-recreate.pid
    log "tunnel-ops recreate started (pid $(cat /tmp/tunnel-ops-recreate.pid))"
    log "STEP:restarting"
    log "STEP:done"
  fi
}

case "$TARGET" in
  sing-box|sing-box-router) update_sing_box ;;
  adguard|adguardhome) update_adguard ;;
  tunnel-ops|tunnel_ops|python|react) update_tunnel_ops ;;
  *)
    log "FAIL: unknown target '$TARGET' (sing-box|adguard|tunnel-ops)"
    exit 2
    ;;
esac
