"""Host health exit-ноды по SSH (os/kernel/apt/docker) с коротким TTL-кэшем."""

import re
import time
from typing import Any

from app.exits import exit_provision_remote as epr
from app.exits import exit_secrets as es
from app.exits import exit_ssh

CACHE_TTL_SEC = 600
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}

_PROBE = r"""
set -e
OS=$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown}")
KERNEL=$(uname -r 2>/dev/null || echo unknown)
UPTIME_SEC=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0)
APT=0
if command -v apt-get >/dev/null 2>&1; then
  APT=$(apt-get -s dist-upgrade 2>/dev/null | grep -c '^Inst ' || true)
fi
echo "OS=$OS"
echo "KERNEL=$KERNEL"
echo "UPTIME_SEC=$UPTIME_SEC"
echo "APT=$APT"
if command -v docker >/dev/null 2>&1; then
  # без docker-группы — пробуем sudo -n
  DOCKER_OUT=$(docker ps -a --format 'DOCKER={{.Names}}|{{.Image}}|{{.Status}}' 2>/dev/null || true)
  if [ -z "$DOCKER_OUT" ]; then
    DOCKER_OUT=$(sudo -n docker ps -a --format 'DOCKER={{.Names}}|{{.Image}}|{{.Status}}' 2>/dev/null || true)
  fi
  if [ -n "$DOCKER_OUT" ]; then
    printf '%s\n' "$DOCKER_OUT"
  else
    echo 'DOCKER_ERR=unavailable'
  fi
else
  echo 'DOCKER_ERR=no-docker'
fi
"""


def _cache_get(exit_id: str) -> dict[str, Any] | None:
    hit = _CACHE.get(exit_id)
    if not hit:
        return None
    ts, payload = hit
    if time.time() - ts > CACHE_TTL_SEC:
        return None
    return dict(payload)


def _cache_put(exit_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    _CACHE[exit_id] = (time.time(), dict(payload))
    return payload


def _image_tag(image: str) -> str | None:
    raw = (image or "").strip()
    if not raw or raw.endswith(":latest") or "@sha256:" in raw:
        return None
    if ":" not in raw:
        return None
    tag = raw.rsplit(":", 1)[-1].strip()
    return tag or None


def _enrich_container_updates(containers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Сверить tag sing-box с GitHub latest (как на enter)."""
    from app.traffic.system_health import _github_latest_release, _update_available

    sing_latest: str | None = None
    out: list[dict[str, Any]] = []
    for raw in containers:
        c = dict(raw)
        image = str(c.get("image") or "")
        name = str(c.get("name") or "")
        blob = f"{name} {image}".lower()
        if "sing-box" in blob:
            if sing_latest is None:
                sing_latest = _github_latest_release("SagerNet/sing-box").get("tag")
            tag = _image_tag(image)
            c["version"] = tag
            c["latest_version"] = sing_latest
            c["update_available"] = _update_available(tag, sing_latest)
        out.append(c)
    return out


def _parse_probe(raw: str) -> dict[str, Any]:
    os_name = ""
    kernel = ""
    uptime_sec: int | None = None
    apt = 0
    containers: list[dict[str, Any]] = []
    for line in (raw or "").splitlines():
        line = line.strip()
        if line.startswith("OS="):
            os_name = line[3:].strip()
        elif line.startswith("KERNEL="):
            kernel = line[7:].strip()
        elif line.startswith("UPTIME_SEC="):
            try:
                uptime_sec = int(line[11:].strip() or "0")
            except ValueError:
                uptime_sec = None
        elif line.startswith("APT="):
            try:
                apt = int(line[4:].strip() or "0")
            except ValueError:
                apt = 0
        elif line.startswith("DOCKER="):
            body = line[7:]
            parts = body.split("|", 2)
            if len(parts) >= 3:
                containers.append({
                    "name": parts[0].strip(),
                    "image": parts[1].strip(),
                    "status": parts[2].strip(),
                })
    containers = _enrich_container_updates(containers)
    vpn = [
        c for c in containers
        if re.search(r"(awg|amnezia|wireguard|sing-box|vless|vpn)", str(c["name"]) + str(c["image"]), re.I)
    ]
    return {
        "os": os_name or None,
        "kernel": kernel or None,
        "uptime_sec": uptime_sec,
        "apt_upgradable": apt,
        "containers": containers,
        "vpn_containers": vpn or containers[:8],
    }


def collect_exit_host_health(
    admin_dir,
    exit_id: str,
    *,
    force: bool = False,
) -> dict[str, Any]:
    """Снять os/kernel/apt/docker с exit по SSH."""
    eid = (exit_id or "").strip()
    if not eid:
        return {"ok": False, "error": "exit_id required", "exit_id": eid}

    if not force:
        cached = _cache_get(eid)
        if cached is not None:
            cached["cached"] = True
            return cached

    secrets = es.load_secrets(admin_dir, eid)
    if not secrets:
        return {"ok": False, "error": "no secrets for exit", "exit_id": eid}

    host = str(secrets.get("ssh_host") or "").strip()
    if not host:
        return {"ok": False, "error": "ssh_host missing", "exit_id": eid}

    client = None
    try:
        client = epr.ssh_connect_from_secrets(secrets)
        raw = exit_ssh.exec_checked(client, _PROBE, timeout=90)
        parsed = _parse_probe(raw)
        payload = {
            "ok": True,
            "exit_id": eid,
            "label": str(secrets.get("label") or eid),
            "ssh_host": host,
            "cached": False,
            "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            **parsed,
        }
        return _cache_put(eid, payload)
    except Exception as exc:  # noqa: BLE001 — наружу в API
        return {
            "ok": False,
            "exit_id": eid,
            "ssh_host": host,
            "error": str(exc)[:400],
            "cached": False,
        }
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                pass
