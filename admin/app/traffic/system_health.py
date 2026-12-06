"""System health snapshot for the overview dashboard."""

from app.infra import dockerutil

import json
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config.settings import settings

# Always-on stack (Amnezia added only when protocols.amnezia.enabled).
WATCHED_CONTAINERS = (
    "vpn-core",
    "sing-box-router",
    "adguardhome",
    "tunnel-ops",
)

LOG_CANDIDATES = (
    Path("/var/log/tunnel-ops-clients-sync.log"),
    Path("/var/log/tunnel-ops-deps.log"),
    Path("/var/log/syslog"),
)


def parse_sing_box_version(raw: str) -> str | None:
    match = re.search(r"(?im)^sing-box version\s+(\S+)", raw or "")
    return match.group(1) if match else None


def parse_amnezia_version(raw: str) -> str | None:
    match = re.search(r"(?i)amneziawg-tools\s+(v?\S+)", raw or "")
    if match:
        return match.group(1)
    match = re.search(r"(?i)\bv(\d+\.\d+\.\d[\w.-]*)", raw or "")
    return match.group(0) if match else None


def parse_adguard_version(raw: str) -> str | None:
    match = re.search(r"(?i)version\s+(v?\d+\.\d+\.\d[\w.-]*)", raw or "")
    return match.group(1) if match else None


def _run_capture(cmd: list[str], *, timeout: float = 12) -> str:
    try:
        if cmd and cmd[0] == "docker":
            result = dockerutil.run(cmd, timeout=int(timeout))
        else:
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout,
            )
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return ""
    out = (result.stdout or "") + (result.stderr or "")
    return out.strip()


def _container_version(name: str) -> str | None:
    """Best-effort software version for a watched container."""
    amnezia = settings.amnezia_container or "amnezia-awg2"
    router = settings.docker_container or "sing-box-router"

    if name in (router, "sing-box-router"):
        binary = Path(settings.sing_box_dir) / "sing-box"
        if binary.is_file():
            return parse_sing_box_version(_run_capture([str(binary), "version"]))
        raw = _run_capture(
            ["docker", "exec", name, "/opt/sing-box/sing-box", "version"]
        )
        return parse_sing_box_version(raw)

    if name in (amnezia, "amnezia-awg2"):
        raw = _run_capture(["docker", "exec", name, "awg", "version"])
        return parse_amnezia_version(raw)

    if name == "adguardhome":
        raw = _run_capture(
            [
                "docker",
                "exec",
                name,
                "/opt/adguardhome/AdGuardHome",
                "--version",
            ]
        )
        return parse_adguard_version(raw)

    if name in ("tunnel-ops", "tunnel_ops"):
        raw = _run_capture(
            [
                "docker",
                "exec",
                name,
                "python3",
                "-c",
                "import sys; print(sys.version.split()[0])",
            ]
        )
        ver = (raw or "").splitlines()[0].strip() if raw else ""
        parts: list[str] = []
        if ver:
            parts.append(f"Python {ver}")
        react = _react_version()
        if react:
            parts.append(f"React {react}")
        return " · ".join(parts) if parts else None

    return None


def _react_version() -> str | None:
    """Версия React из web/package.json (образ или /opt/tunnel-ops)."""
    for path in (
        Path("/app/web/package.json"),
        Path("/opt/tunnel-ops/web/package.json"),
    ):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        ver = str((data.get("dependencies") or {}).get("react") or "").strip()
        if ver:
            return ver.lstrip("^~>=<")
    return None


def _vless_listen_port() -> int | None:
    """listen_port клиентского VLESS, если плагин включён."""
    try:
        from app.protocols import protocols_config as pcfg

        admin = Path(settings.sing_box_dir) / "admin"
        block = pcfg.inbound(admin, "vless_reality")
        if not block.get("enabled"):
            return None
        port = int(block.get("listen_port") or 0)
        return port if 1 <= port <= 65535 else None
    except Exception:
        return None


def _parse_docker_time(raw: str) -> datetime | None:
    text = (raw or "").strip()
    if not text or text.startswith("0001-01-01"):
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _uptime_sec(started_at: str | None, *, now: datetime | None = None) -> int | None:
    started = _parse_docker_time(started_at or "")
    if not started:
        return None
    current = now or datetime.now(timezone.utc)
    return max(0, int((current - started).total_seconds()))


def _docker_inspect(name: str) -> dict[str, Any] | None:
    """Полный docker inspect объекта контейнера."""
    try:
        r = dockerutil.run(
            ["docker", "inspect", name],
            capture_output=True,
            text=True,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return None
    if r.returncode != 0:
        return None
    try:
        data = json.loads((r.stdout or "").strip() or "null")
    except json.JSONDecodeError:
        return None
    if isinstance(data, list) and data and isinstance(data[0], dict):
        return data[0]
    return data if isinstance(data, dict) else None


def parse_container_network(
    inspect: dict[str, Any],
    *,
    vip: str | None = None,
) -> dict[str, Any]:
    """IP/порты/shared netns из docker inspect."""
    mode = str((inspect.get("HostConfig") or {}).get("NetworkMode") or "")
    shared: str | None = None
    if mode.startswith("container:"):
        shared = "vpn-core"
    nets = (inspect.get("NetworkSettings") or {}).get("Networks") or {}
    ips: list[str] = []
    net_ips: list[dict[str, str]] = []
    if isinstance(nets, dict):
        for net_name, net in nets.items():
            if not isinstance(net, dict):
                continue
            ip = str(net.get("IPAddress") or "").strip()
            if not ip:
                continue
            if ip not in ips:
                ips.append(ip)
            net_ips.append({"network": str(net_name), "ip": ip})
    if vip and vip not in ips:
        ips.insert(0, vip)
    ports_obj = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
    exposed = (inspect.get("Config") or {}).get("ExposedPorts") or {}
    port_keys: set[str] = set()
    if isinstance(ports_obj, dict):
        port_keys.update(str(k) for k in ports_obj.keys())
    if isinstance(exposed, dict):
        port_keys.update(str(k) for k in exposed.keys())
    ports = sorted(port_keys, key=lambda p: (p.split("/")[0].zfill(5), p))
    return {
        "ips": ips,
        "ports": ports,
        "shared_netns": shared,
        "net_ips": net_ips,
        "ports_obj": ports_obj if isinstance(ports_obj, dict) else {},
    }


def _access_rows(name: str, net: dict[str, Any]) -> list[dict[str, str]]:
    """Понятные адреса доступа (dns/admin/listen) для карточек health."""
    rows: list[dict[str, str]] = []
    if name == "adguardhome":
        addrs: list[str] = []
        vip = (settings.adguard_vip or "").strip()
        if vip:
            addrs.append(vip)
        for ip in net.get("ips") or []:
            ip_s = str(ip).strip()
            if ip_s and ip_s not in addrs:
                addrs.append(ip_s)
        for addr in addrs:
            rows.append({"label": "dns", "value": addr})
        return rows
    if name in ("tunnel-ops", "tunnel_ops"):
        vip = (settings.admin_vip or "").strip()
        if vip:
            rows.append({"label": "admin", "value": f"http://{vip}:8088/"})
        return rows
    if name == "vpn-core":
        seen_ports: set[str] = set()
        ports_obj = net.get("ports_obj") or {}
        if isinstance(ports_obj, dict):
            for key, binds in ports_obj.items():
                parts = str(key).split("/", 1)
                cport = parts[0]
                proto = parts[1] if len(parts) > 1 else "tcp"
                if cport == "8088":
                    continue
                if not isinstance(binds, list) or not binds:
                    continue
                value = f"{cport}/{proto}"
                if value in seen_ports:
                    continue
                seen_ports.add(value)
                label = "awg" if proto == "udp" else "vless" if proto == "tcp" else proto
                rows.append({"label": label, "value": value})
        vless_port = _vless_listen_port()
        if vless_port:
            value = f"{vless_port}/tcp"
            if value not in seen_ports:
                rows.append({"label": "vless", "value": value})
        for item in net.get("net_ips") or []:
            if not isinstance(item, dict):
                continue
            net_name = str(item.get("network") or "").strip() or "net"
            if net_name == "bridge":
                continue
            ip = str(item.get("ip") or "").strip()
            if ip:
                rows.append({"label": net_name, "value": ip})
        return rows
    return rows


_LATEST_CACHE: dict[str, Any] = {"ts": 0.0, "sing-box": None}


def _plain_release_notes(body: str, *, limit: int = 1200) -> str:
    """Сжать markdown body релиза до короткого plain-text."""
    text = re.sub(r"\r\n?", "\n", body or "")
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"^#+\s*", "", text, flags=re.M)
    text = re.sub(r":[a-z0-9_+-]+:", "", text, flags=re.I)  # :memo:
    text = re.sub(r"^\s*[-*+]\s+", "• ", text, flags=re.M)
    text = re.sub(r"[*_`]+", "", text)
    # пустые «Release Notes» без содержания
    text = re.sub(r"(?im)^\s*release notes\s*$", "", text)
    lines = [ln.rstrip() for ln in text.split("\n")]
    lines = [ln for ln in lines if ln.strip()]
    text = "\n".join(lines).strip()
    if len(text) > limit:
        text = text[: limit - 1].rstrip() + "…"
    return text


def _github_latest_release(repo: str) -> dict[str, str | None]:
    """Cached GitHub latest release: tag + notes (best-effort)."""
    import time
    import urllib.request

    now = time.time()
    cached = _LATEST_CACHE.get(repo)
    ts_key = f"ts:{repo}"
    if (
        isinstance(cached, dict)
        and cached.get("tag")
        and now - float(_LATEST_CACHE.get(ts_key) or 0) < 3600
    ):
        return {"tag": cached.get("tag"), "notes": cached.get("notes")}
    # старый кэш — только tag-строка
    if isinstance(cached, str) and now - float(_LATEST_CACHE.get(ts_key) or 0) < 3600:
        return {"tag": cached, "notes": None}
    try:
        req = urllib.request.Request(
            f"https://api.github.com/repos/{repo}/releases/latest",
            headers={"Accept": "application/vnd.github+json", "User-Agent": "tunnel-ops"},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        tag = str(data.get("tag_name") or "").lstrip("v")
        if tag:
            notes = _plain_release_notes(str(data.get("body") or ""))
            entry = {"tag": tag, "notes": notes or None}
            _LATEST_CACHE[repo] = entry
            _LATEST_CACHE[ts_key] = now
            return entry
    except Exception:
        if isinstance(cached, dict) and cached.get("tag"):
            return {"tag": cached.get("tag"), "notes": cached.get("notes")}
        if isinstance(cached, str):
            return {"tag": cached, "notes": None}
        return {"tag": None, "notes": None}
    return {"tag": None, "notes": None}


def _github_latest_tag(repo: str) -> str | None:
    """Cached GitHub latest stable tag (best-effort)."""
    return _github_latest_release(repo).get("tag")


def _version_cmp_tuple(ver: str) -> tuple:
    parts: list[Any] = []
    for chunk in re.split(r"[^0-9A-Za-z]+", (ver or "").lstrip("v")):
        if not chunk:
            continue
        parts.append(int(chunk) if chunk.isdigit() else chunk)
    return tuple(parts)


def _update_available(current: str | None, latest: str | None) -> bool | None:
    if not current or not latest:
        return None
    try:
        return _version_cmp_tuple(current) < _version_cmp_tuple(latest)
    except Exception:
        return None


def container_health(name: str, *, now: datetime | None = None) -> dict[str, Any]:
    info = _docker_inspect(name)
    state = (info or {}).get("State") if info else None
    if not isinstance(state, dict):
        return {
            "name": name,
            "exists": False,
            "status": "missing",
            "running": False,
            "started_at": None,
            "uptime_sec": None,
            "health": None,
            "version": None,
            "latest_version": None,
            "latest_notes": None,
            "update_available": None,
            "ips": [],
            "ports": [],
            "shared_netns": None,
            "access": [],
        }
    status = str(state.get("Status") or "unknown")
    started_at = str(state.get("StartedAt") or "") or None
    health = None
    health_obj = state.get("Health")
    if isinstance(health_obj, dict):
        health = str(health_obj.get("Status") or "") or None
    running = bool(state.get("Running")) and status == "running"
    version = _container_version(name) if running else None
    latest = None
    notes = None
    update = None
    if name in (settings.docker_container or "sing-box-router", "sing-box-router"):
        rel = _github_latest_release("SagerNet/sing-box")
        latest = rel.get("tag")
        notes = rel.get("notes")
        update = _update_available(version, latest)
    elif name == "adguardhome":
        rel = _github_latest_release("AdguardTeam/AdGuardHome")
        latest = rel.get("tag")
        notes = rel.get("notes")
        update = _update_available(version, latest)
    elif name in (settings.amnezia_container or "amnezia-awg2", "amnezia-awg2"):
        rel = _github_latest_release("amnezia-vpn/amneziawg-tools")
        latest = rel.get("tag")
        notes = rel.get("notes")
        update = _update_available(version, latest)
    elif name in ("tunnel-ops", "tunnel_ops"):
        # local control plane — no upstream release channel
        latest = None
        update = False if version else None
    vip = settings.adguard_vip if name == "adguardhome" else None
    net = parse_container_network(info or {}, vip=vip)
    access = _access_rows(name, net)
    ips = [] if access else net["ips"]
    ports = [] if access else net["ports"]
    shared = net["shared_netns"]
    return {
        "name": name,
        "exists": True,
        "status": status,
        "running": running,
        "started_at": started_at,
        "uptime_sec": _uptime_sec(started_at, now=now),
        "health": health,
        "version": version,
        "latest_version": latest,
        "latest_notes": notes,
        "update_available": update,
        "ips": ips,
        "ports": ports,
        "shared_netns": shared,
        "access": access,
    }


def disk_usage_for(path: str | Path) -> dict[str, Any] | None:
    target = Path(path)
    try:
        usage = shutil.disk_usage(target)
    except OSError:
        return None
    total = int(usage.total)
    used = int(usage.used)
    free = int(usage.free)
    percent = round((used / total) * 100, 1) if total else 0.0
    return {
        "path": str(target),
        "total_bytes": total,
        "used_bytes": used,
        "free_bytes": free,
        "used_percent": percent,
    }


def _file_size(path: Path) -> dict[str, Any] | None:
    try:
        st = path.stat()
    except OSError:
        return None
    return {
        "path": str(path),
        "name": path.name,
        "size_bytes": int(st.st_size),
        "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
    }


def collect_log_sizes(extra: list[Path] | None = None) -> list[dict[str, Any]]:
    paths = list(LOG_CANDIDATES)
    if extra:
        paths.extend(extra)
    sing_box = Path(settings.sing_box_dir)
    admin = sing_box / "admin"
    paths.extend(
        [
            sing_box / "config.json",
            sing_box / "geo-blocked-domains.txt",
            sing_box / "geo-blocked.srs",
            admin / "routing.json",
            admin / "clients.json",
            admin / "wg_clients.json",
            admin / "wg-plain.dump",
            admin / "routing-log-state.json",
        ]
    )
    # Live routing / access logs if present under sing-box.
    for pattern in ("*.log", "logs/*.log", "admin/routing-log/*"):
        paths.extend(sorted(sing_box.glob(pattern))[:12])

    seen: set[str] = set()
    rows: list[dict[str, Any]] = []
    for path in paths:
        key = str(path)
        if key in seen:
            continue
        seen.add(key)
        info = _file_size(path)
        if info:
            rows.append(info)
    rows.sort(key=lambda row: row["size_bytes"], reverse=True)
    return rows[:12]


def _kernel_release() -> str:
    raw = _run_capture(["uname", "-r"], timeout=3)
    return (raw or "").splitlines()[0].strip() if raw else ""


def _ndpi_module_loaded() -> bool:
    """Admin image has no lsmod; /proc/modules is still the host table."""
    try:
        text = Path("/proc/modules").read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return False
    for line in text.splitlines():
        if line.split(None, 1)[:1] == ["xt_ndpi"]:
            return True
    return False


def _ndpi_meta_path() -> Path:
    return Path(settings.sing_box_dir) / "admin" / "xt_ndpi.meta.json"


def _ndpi_modinfo_via_host() -> dict[str, str]:
    """Prefer meta written by install-ndpi.sh; optional live modinfo fallback."""
    out = {"vermagic": "", "srcversion": "", "filename": ""}
    meta_path = _ndpi_meta_path()
    if meta_path.is_file():
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                out["vermagic"] = str(data.get("vermagic") or "").strip()
                out["srcversion"] = str(data.get("srcversion") or "").strip()
                out["filename"] = str(data.get("filename") or "").strip()
                if out["vermagic"] or out["filename"]:
                    return out
        except (OSError, json.JSONDecodeError):
            pass
    import time

    cached = _LATEST_CACHE.get("ndpi_modinfo")
    ts = float(_LATEST_CACHE.get("ts:ndpi_modinfo") or 0)
    now = time.time()
    if isinstance(cached, dict) and now - ts < 300:
        return cached
    try:
        r = dockerutil.run([
                "docker",
                "run",
                "--rm",
                "-v",
                "/lib/modules:/lib/modules:ro",
                "ubuntu:24.04",
                "bash",
                "-c",
                "modinfo -F vermagic xt_ndpi; echo ---; modinfo -F srcversion xt_ndpi; echo ---; modinfo -F filename xt_ndpi",
            ],
            capture_output=True,
            text=True,
            timeout=45,
        )
        parts = ((r.stdout or "") + (r.stderr or "")).split("---")
        if len(parts) >= 1 and parts[0].strip():
            out["vermagic"] = parts[0].strip().splitlines()[0].strip()
        if len(parts) >= 2 and parts[1].strip():
            out["srcversion"] = parts[1].strip().splitlines()[0].strip()
        if len(parts) >= 3 and parts[2].strip():
            out["filename"] = parts[2].strip().splitlines()[0].strip()
    except (OSError, subprocess.TimeoutExpired):
        pass
    _LATEST_CACHE["ndpi_modinfo"] = out
    _LATEST_CACHE["ts:ndpi_modinfo"] = now
    return out


def _ndpi_protocol_count() -> int:
    try:
        from app.traffic import ndpi_protocols as np

        return len(np.protocol_ids())
    except Exception:
        return 0


def ndpi_health() -> dict[str, Any]:
    """Host xt_ndpi module status (version / kernel match / protocol catalog)."""
    kernel = _kernel_release()
    loaded = _ndpi_module_loaded()
    info = _ndpi_modinfo_via_host() if loaded else {"vermagic": "", "srcversion": "", "filename": ""}
    if not loaded:
        # still try modinfo — module may be installed but not loaded
        info = _ndpi_modinfo_via_host()
    vermagic = info.get("vermagic") or ""
    srcversion = info.get("srcversion") or ""
    module_path = info.get("filename") or None
    kernel_ok = bool(kernel and vermagic and kernel in vermagic)
    version = vermagic.split()[0] if vermagic else (srcversion or None)
    latest = _github_latest_tag("betolj/ndpi-netfilter")
    update = None
    if not loaded or not kernel_ok:
        update = True if latest else None
    elif version and latest:
        update = False
    proto_count = _ndpi_protocol_count() if loaded else 0
    status = "loaded" if loaded else ("installed" if module_path else "missing")
    if loaded and vermagic and not kernel_ok:
        status = "mismatch"
    return {
        "name": "xt_ndpi",
        "loaded": loaded,
        "status": status,
        "running": bool(loaded and (kernel_ok or not vermagic)),
        "version": version,
        "vermagic": vermagic or None,
        "srcversion": srcversion or None,
        "kernel": kernel or None,
        "kernel_ok": kernel_ok if vermagic else None,
        "module_path": module_path,
        "protocols": proto_count,
        "latest_version": latest,
        "update_available": update,
    }


def _amnezia_plugin_enabled() -> bool:
    try:
        from app.protocols import protocols_config as pcfg

        admin = Path(settings.sing_box_dir) / "admin"
        return bool(pcfg.inbound(admin, "amnezia").get("enabled"))
    except Exception:
        return False


def _vless_plugin_enabled() -> bool:
    try:
        from app.protocols import protocols_config as pcfg

        admin = Path(settings.sing_box_dir) / "admin"
        return bool(pcfg.inbound(admin, "vless_reality").get("enabled"))
    except Exception:
        return False


def collect_system_health(
    *,
    exits: list[dict[str, Any]] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    current = now or datetime.now(timezone.utc)
    names = list(WATCHED_CONTAINERS)
    router = settings.docker_container or "sing-box-router"
    if router and router not in names:
        names.append(router)
    if _amnezia_plugin_enabled():
        amnezia = settings.amnezia_container or "amnezia-awg2"
        if amnezia not in names:
            names.append(amnezia)
    if _vless_plugin_enabled() and "vless-tcp-map" not in names:
        names.append("vless-tcp-map")
    containers = [container_health(name, now=current) for name in names]

    exit_rows = exits or []
    ndpi = ndpi_health()
    return {
        "updated_at": current.isoformat(),
        "containers": containers,
        "containers_running": sum(1 for c in containers if c.get("running")),
        "containers_total": len(containers),
        "ndpi": ndpi,
        "disk": disk_usage_for(settings.sing_box_dir),
        "logs": collect_log_sizes(),
        "exits": [
            {
                "id": row.get("id"),
                "label": row.get("label"),
                "healthy": bool(row.get("healthy")),
                "handshake_age_sec": row.get("handshake_age_sec"),
                "interface": row.get("interface"),
                "protocol": row.get("protocol"),
                "endpoint": row.get("endpoint"),
                "transport": row.get("transport"),
                "outbound": row.get("outbound"),
            }
            for row in exit_rows
        ],
        "exits_healthy": sum(1 for row in exit_rows if row.get("healthy")),
        "exits_total": len(exit_rows),
    }
