"""Live presence / last-seen для клиентского VLESS."""

import json
import os
import subprocess
import time
from pathlib import Path
from typing import Any

from app.config.settings import settings
from app.protocols import protocols_config as pc


def _id_re():
    from app.clients.vless_clients import ID_RE
    return ID_RE


def _read_clients(admin_dir: Path):
    from app.clients.vless_clients import read_clients
    return read_clients(admin_dir)

_LIVE_AT = 0.0
_LIVE_MAP: dict[str, dict[str, Any]] = {}
_LIVE_TTL_SEC = 5.0
LAST_SEEN_FILE = "vless_last_seen.json"


def _last_seen_path(admin_dir: Path) -> Path:
    return admin_dir / LAST_SEEN_FILE


def _load_last_seen(admin_dir: Path) -> dict[str, dict[str, Any]]:
    path = _last_seen_path(admin_dir)
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, Any]] = {}
    for key, val in raw.items():
        if not isinstance(val, dict):
            continue
        cid = str(key or "").strip()
        if not cid or not _id_re().match(cid):
            continue
        try:
            ts = int(val.get("latest_handshake_unix") or 0)
        except (TypeError, ValueError):
            ts = 0
        rip = str(val.get("real_ip") or "").strip()
        if ts <= 0 and not rip:
            continue
        out[cid] = {"real_ip": rip, "latest_handshake_unix": ts if ts > 0 else None}
    return out


def _save_last_seen(admin_dir: Path, data: dict[str, dict[str, Any]]) -> None:
    path = _last_seen_path(admin_dir)
    try:
        admin_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError:
        pass


def _peer_ip_from_ss_endpoint(raw: str) -> str:
    """`[::ffff:1.2.3.4]:12345` / `1.2.3.4:12345` → `1.2.3.4`."""
    s = str(raw or "").strip()
    if not s:
        return ""
    if s.startswith("["):
        end = s.find("]")
        host = s[1:end] if end > 0 else s
    else:
        host = s.rsplit(":", 1)[0]
    if host.startswith("::ffff:"):
        host = host[7:]
    host = host.strip()
    if not host or host in ("*", "0.0.0.0", "::"):
        return ""
    # Ignore docker/bridge noise.
    if host.startswith(("172.17.", "172.18.", "172.30.", "10.8.1.", "127.")):
        return ""
    return host


def _vless_listen_port(admin_dir: Path) -> int:
    try:
        return int(pc.inbound(admin_dir, "vless_reality").get("listen_port") or 443)
    except (TypeError, ValueError):
        return 443


def _fetch_vless_peer_ips(admin_dir: Path) -> set[str]:
    """Public client IPs with ESTABLISHED TCP to Reality listen port (amnezia netns)."""
    port = _vless_listen_port(admin_dir)
    container = (settings.amnezia_container or "amnezia-awg2").strip()
    cmd = [
        "docker",
        "exec",
        container,
        "ss",
        "-H",
        "-tn",
        "state",
        "established",
        f"( sport = :{port} )",
    ]
    try:
        from app.infra import dockerutil

        r = dockerutil.run(cmd, timeout=8)
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return set()
    if r.returncode != 0:
        return set()
    peers: set[str] = set()
    for line in (r.stdout or "").splitlines():
        parts = line.split()
        if len(parts) < 4:
            continue
        rip = _peer_ip_from_ss_endpoint(parts[3])
        if rip:
            peers.add(rip)
    return peers


def live_presence_map(admin_dir: Path) -> dict[str, dict[str, Any]]:
    """client_id → real_ip / handshake_age_sec from TCP peers on Reality port + sticky last-seen."""
    global _LIVE_AT, _LIVE_MAP
    now = time.time()
    if now - _LIVE_AT < _LIVE_TTL_SEC and _LIVE_MAP:
        return _LIVE_MAP

    stored = _load_last_seen(admin_dir)
    clients = [c for c in _read_clients(admin_dir) if c.get("id")]
    # Disabled clients never count as online (TCP may linger until apply drops UUID).
    enabled_ids = [str(c["id"]) for c in clients if bool(c.get("enabled", True))]
    all_ids = [str(c["id"]) for c in clients]

    active: dict[str, dict[str, Any]] = {}

    peers = _fetch_vless_peer_ips(admin_dir)
    used_ips: set[str] = set()

    # Sticky revive: known client IP still connected.
    for cid in enabled_ids:
        if cid in active:
            continue
        prev_ip = str((stored.get(cid) or {}).get("real_ip") or "").strip()
        if prev_ip and prev_ip in peers and prev_ip not in used_ips:
            active[cid] = {
                "real_ip": prev_ip,
                "latest_handshake_unix": int(now),
                "handshake_age_sec": 0,
                "online": True,
            }
            used_ips.add(prev_ip)

    remaining = {ip for ip in peers if ip not in used_ips}
    unassigned = [cid for cid in enabled_ids if cid not in active]

    # Single leftover enabled client ↔ leftover peer(s).
    if unassigned and remaining:
        if len(unassigned) == 1:
            cid = unassigned[0]
            rip = sorted(remaining)[0]
            active[cid] = {
                "real_ip": rip,
                "latest_handshake_unix": int(now),
                "handshake_age_sec": 0,
                "online": True,
            }

    for cid, row in active.items():
        stored[cid] = {
            "real_ip": row.get("real_ip") or "",
            "latest_handshake_unix": row.get("latest_handshake_unix"),
        }
    if active:
        _save_last_seen(admin_dir, stored)

    result: dict[str, dict[str, Any]] = {}
    for cid in all_ids:
        if cid in active:
            result[cid] = active[cid]
            continue
        row = stored.get(cid) or {}
        ts = row.get("latest_handshake_unix")
        try:
            ts_i = int(ts) if ts else 0
        except (TypeError, ValueError):
            ts_i = 0
        age = max(0, int(now) - ts_i) if ts_i > 0 else None
        result[cid] = {
            "real_ip": str(row.get("real_ip") or ""),
            "latest_handshake_unix": ts_i if ts_i > 0 else None,
            "handshake_age_sec": age,
            "online": False,
        }
    _LIVE_MAP = result
    _LIVE_AT = now
    return result

