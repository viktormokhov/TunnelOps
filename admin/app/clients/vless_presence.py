"""Live presence / last-seen для клиентского VLESS."""

import json
import os
import time
from pathlib import Path
from typing import Any

_LIVE_AT = 0.0
_LIVE_MAP: dict[str, dict[str, Any]] = {}
_LIVE_TTL_SEC = 5.0
LAST_SEEN_FILE = "vless_last_seen.json"


def _id_re():
    from app.clients.vless_clients import ID_RE

    return ID_RE


def _read_clients(admin_dir: Path):
    from app.clients.vless_clients import read_clients

    return read_clients(admin_dir)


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
        path.write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        os.chmod(path, 0o600)
    except OSError:
        pass


def _public_peer_ip(raw: str) -> str:
    """Нормализовать source IP; отбросить docker/loopback."""
    host = str(raw or "").strip()
    if host.startswith("::ffff:"):
        host = host[7:]
    host = host.strip()
    if not host or host in ("*", "0.0.0.0", "::"):
        return ""
    if host.startswith(("172.17.", "172.18.", "172.30.", "10.8.1.", "127.")):
        return ""
    return host


def _listen_port(admin_dir: Path) -> int:
    from app.protocols import protocols_config as pc

    try:
        return int(pc.inbound(admin_dir, "vless_reality").get("listen_port") or 443)
    except (TypeError, ValueError):
        return 443


def _peers_from_host(listen_port: int) -> list[str]:
    """Публичные ESTABLISHED peer IP на host :listen."""
    from app.infra import dockerutil

    try:
        lines = dockerutil.run_script(
            "vless-presence-peers.sh",
            argv=[str(int(listen_port))],
            timeout=8,
        )
    except Exception:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in lines or []:
        ip = _public_peer_ip(str(raw or "").strip())
        if not ip or ip in seen:
            continue
        if "FAIL" in ip or "usage:" in ip:
            continue
        seen.add(ip)
        out.append(ip)
    return out


def _active_from_clash(
    enabled_ids: set[str],
    *,
    now: float,
) -> dict[str, dict[str, Any]]:
    """Онлайн по Clash metadata.user = client id."""
    from app.clients import vless_clients as vc
    from app.clients import vless_session_watch as vsw

    active: dict[str, dict[str, Any]] = {}
    for conn in vsw.fetch_connections():
        if not isinstance(conn, dict):
            continue
        meta = conn.get("metadata") or {}
        if not isinstance(meta, dict):
            continue
        inbound = str(meta.get("inbound") or meta.get("inboundName") or "").strip()
        if inbound and inbound != vc.INBOUND_TAG:
            continue
        user = str(meta.get("user") or "").strip()
        if not user or user not in enabled_ids:
            continue
        rip = _public_peer_ip(
            str(meta.get("sourceIP") or meta.get("sourceIp") or ""),
        )
        prev = active.get(user)
        if prev and prev.get("real_ip") and not rip:
            continue
        active[user] = {
            "real_ip": rip or str((prev or {}).get("real_ip") or ""),
            "latest_handshake_unix": int(now),
            "handshake_age_sec": 0,
            "online": True,
        }
    return active


def _active_from_host_peers(
    enabled_ids: set[str],
    stored: dict[str, dict[str, Any]],
    peers: list[str],
    *,
    now: float,
) -> dict[str, dict[str, Any]]:
    """Fallback: живые TCP на Reality-порту (один клиент → он; иначе match last real_ip)."""
    if not peers or not enabled_ids:
        return {}
    peer_set = set(peers)
    active: dict[str, dict[str, Any]] = {}
    if len(enabled_ids) == 1:
        cid = next(iter(enabled_ids))
        active[cid] = {
            "real_ip": peers[0],
            "latest_handshake_unix": int(now),
            "handshake_age_sec": 0,
            "online": True,
        }
        return active
    for cid in enabled_ids:
        rip = _public_peer_ip(str((stored.get(cid) or {}).get("real_ip") or ""))
        if rip and rip in peer_set:
            active[cid] = {
                "real_ip": rip,
                "latest_handshake_unix": int(now),
                "handshake_age_sec": 0,
                "online": True,
            }
    return active


def live_presence_map(admin_dir: Path) -> dict[str, dict[str, Any]]:
    """client_id → real_ip / age: Clash auth или host TCP peers."""
    global _LIVE_AT, _LIVE_MAP
    now = time.time()
    if now - _LIVE_AT < _LIVE_TTL_SEC and _LIVE_MAP:
        return _LIVE_MAP

    stored = _load_last_seen(admin_dir)
    clients = [c for c in _read_clients(admin_dir) if c.get("id")]
    enabled_ids = {
        str(c["id"]) for c in clients if bool(c.get("enabled", True))
    }
    all_ids = [str(c["id"]) for c in clients]

    active = _active_from_clash(enabled_ids, now=now)
    if not active:
        peers = _peers_from_host(_listen_port(admin_dir))
        active = _active_from_host_peers(enabled_ids, stored, peers, now=now)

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
