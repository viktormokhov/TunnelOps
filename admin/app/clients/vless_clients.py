"""Клиентский VLESS + Reality на enter (UUID / URI / inbound users)."""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

from app.clients import qr_util
from app.clients import vless_reality_keys as vrs
from app.config import paths
from app.exits import exit_vless as ev
from app.i18n import t
from app.protocols import protocols_config as pc

INBOUND_TAG = "vless-in"
NAME_RE = re.compile(r"^[\w.\- ]{1,64}$", re.UNICODE)
ID_RE = re.compile(r"^c_[0-9a-f]{12}$")


def clients_path(admin_dir: Path) -> Path:
    return admin_dir / paths.VLESS_CLIENTS_FILE


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _new_id() -> str:
    return f"c_{uuid.uuid4().hex[:12]}"


def _normalize_client(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    cid = str(raw.get("id") or "").strip()
    name = str(raw.get("name") or "").strip()
    uuid_s = str(raw.get("uuid") or "").strip()
    flow = str(raw.get("flow") or "").strip() or ev.DEFAULT_FLOW
    if not cid or not ID_RE.match(cid):
        return None
    if not name or not NAME_RE.match(name):
        return None
    if not uuid_s or not ev.UUID_RE.match(uuid_s):
        return None
    allow_share = bool(raw.get("allow_share"))
    try:
        max_sessions = int(raw.get("max_sessions", 1))
    except (TypeError, ValueError):
        max_sessions = 1
    if max_sessions < 0:
        max_sessions = 0
    if allow_share:
        max_sessions = 0
    elif max_sessions < 1:
        max_sessions = 1
    out: dict[str, Any] = {
        "id": cid,
        "name": name,
        "uuid": uuid_s,
        "flow": flow,
        "allow_share": allow_share,
        "max_sessions": max_sessions,
        "created_at": str(raw.get("created_at") or _now()),
    }
    return out


def read_clients(admin_dir: Path) -> list[dict[str, Any]]:
    path = clients_path(admin_dir)
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    items = raw.get("clients") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for row in items:
        norm = _normalize_client(row if isinstance(row, dict) else None)
        if norm:
            out.append(norm)
    return out


def write_clients(admin_dir: Path, clients: list[dict[str, Any]]) -> list[dict[str, Any]]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    cleaned: list[dict[str, Any]] = []
    for row in clients:
        norm = _normalize_client(row)
        if norm:
            cleaned.append(norm)
    path = clients_path(admin_dir)
    path.write_text(
        json.dumps({"clients": cleaned}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return cleaned


def get_client(admin_dir: Path, client_id: str) -> dict[str, Any] | None:
    cid = (client_id or "").strip()
    for row in read_clients(admin_dir):
        if row["id"] == cid:
            return row
    return None


def list_client_rows(admin_dir: Path) -> list[dict[str, Any]]:
    """Строки для merged clients UI."""
    rows: list[dict[str, Any]] = []
    for item in read_clients(admin_dir):
        rows.append(
            {
                "client_id": item["id"],
                "amnezia_name": item["name"],
                "vpn_ip": "",
                "alias": "",
                "display_name": item["name"],
                "real_ip": "",
                "blocked_protocols": [],
                "blocked_sites": [],
                "client_exit": "",
                "client_exit_all_traffic": False,
                "client_routes": [],
                "rate_limit_download": None,
                "rate_limit_upload": None,
                "enabled": True,
                "tunnel_type": "vless",
                "allow_share": bool(item.get("allow_share")),
                "max_sessions": int(item.get("max_sessions") or 0),
                "handshake_age_sec": None,
                "latest_handshake_unix": None,
            }
        )
    return rows


def build_share_uri(
    *,
    uuid_s: str,
    host: str,
    port: int,
    public_key: str,
    short_id: str,
    server_name: str,
    flow: str,
    name: str,
) -> str:
    params = {
        "encryption": "none",
        "flow": flow or ev.DEFAULT_FLOW,
        "security": "reality",
        "sni": server_name or ev.DEFAULT_SERVER_NAME,
        "fp": "chrome",
        "pbk": public_key,
        "sid": short_id or "",
        "type": "tcp",
    }
    query = urlencode(params)
    fragment = quote(name or "vless", safe="")
    return f"vless://{uuid_s}@{host}:{int(port)}?{query}#{fragment}"


def build_inbound(
    *,
    listen_port: int,
    server_name: str,
    dest: str,
    private_key: str,
    short_id: str,
    clients: list[dict[str, Any]],
) -> dict[str, Any]:
    """Собрать sing-box VLESS+Reality inbound для enter."""
    hs_host, hs_port = ev.parse_dest(dest)
    users = [
        {
            "name": row["id"],
            "uuid": row["uuid"],
            "flow": row.get("flow") or ev.DEFAULT_FLOW,
        }
        for row in clients
    ]
    return {
        "type": "vless",
        "tag": INBOUND_TAG,
        "listen": "::",
        "listen_port": int(listen_port),
        "users": users,
        "tls": {
            "enabled": True,
            "server_name": server_name or ev.DEFAULT_SERVER_NAME,
            "reality": {
                "enabled": True,
                "handshake": {
                    "server": hs_host,
                    "server_port": hs_port,
                },
                "private_key": private_key,
                "short_id": [short_id] if short_id else [""],
            },
        },
    }


def sync_vless_inbound(cfg: dict[str, Any], admin_dir: Path) -> dict[str, Any]:
    """Добавить/обновить/убрать inbound vless-in по protocols + clients."""
    protos = pc.read_protocols(admin_dir)
    block = protos.get("vless_reality") or {}
    inbounds = [row for row in (cfg.get("inbounds") or []) if isinstance(row, dict)]
    others = [row for row in inbounds if row.get("tag") != INBOUND_TAG]
    if not block.get("enabled"):
        cfg["inbounds"] = others
        return cfg
    secrets = vrs.load_secrets(admin_dir)
    if not secrets:
        cfg["inbounds"] = others
        return cfg
    clients = read_clients(admin_dir)
    inbound = build_inbound(
        listen_port=int(block.get("listen_port") or 8443),
        server_name=str(block.get("server_name") or ev.DEFAULT_SERVER_NAME),
        dest=str(block.get("dest") or f"{ev.DEFAULT_SERVER_NAME}:443"),
        private_key=secrets["private_key"],
        short_id=secrets.get("short_id") or "",
        clients=clients,
    )
    cfg["inbounds"] = [*others, inbound]
    return cfg


def create_client(
    admin_dir: Path,
    name: str,
    *,
    allow_share: bool = False,
) -> dict[str, Any]:
    name = (name or "").strip()
    if not name or not NAME_RE.match(name):
        raise ValueError(t("err.client_name_required"))
    protos = pc.read_protocols(admin_dir)
    block = protos.get("vless_reality") or {}
    if not block.get("enabled"):
        raise ValueError(t("clients.enable_vless_settings"))
    vrs.ensure_secrets(admin_dir, short_id=str(block.get("short_id") or "") or None)
    clients = read_clients(admin_dir)
    row = {
        "id": _new_id(),
        "name": name,
        "uuid": ev.generate_uuid(),
        "flow": ev.DEFAULT_FLOW,
        "allow_share": bool(allow_share),
        "max_sessions": 0 if allow_share else 1,
        "created_at": _now(),
    }
    clients.append(row)
    write_clients(admin_dir, clients)
    return get_client_config(admin_dir, row["id"])


def reissue_client(admin_dir: Path, client_id: str) -> dict[str, Any]:
    clients = read_clients(admin_dir)
    found = False
    for row in clients:
        if row["id"] == client_id:
            row["uuid"] = ev.generate_uuid()
            found = True
            break
    if not found:
        raise ValueError(t("err.client_not_found"))
    write_clients(admin_dir, clients)
    return get_client_config(admin_dir, client_id)


def delete_client(admin_dir: Path, client_id: str) -> dict[str, Any]:
    clients = read_clients(admin_dir)
    kept = [row for row in clients if row["id"] != client_id]
    if len(kept) == len(clients):
        raise ValueError(t("err.client_not_found"))
    write_clients(admin_dir, kept)
    return {"ok": True, "client_id": client_id}


def get_client_config(admin_dir: Path, client_id: str) -> dict[str, Any]:
    row = get_client(admin_dir, client_id)
    if not row:
        raise ValueError(t("err.client_not_found"))
    ib = pc.inbound(admin_dir, "vless_reality")
    host = (ib.get("endpoint_host") or "").strip()
    if not host:
        raise ValueError(t("clients.need_endpoint"))
    secrets = vrs.load_secrets(admin_dir) or {}
    public_key = secrets.get("public_key") or ""
    short_id = secrets.get("short_id") or str(ib.get("short_id") or "")
    if not public_key:
        raise ValueError("vless reality secrets missing")
    uri = build_share_uri(
        uuid_s=row["uuid"],
        host=host,
        port=int(ib.get("listen_port") or 8443),
        public_key=public_key,
        short_id=short_id,
        server_name=str(ib.get("server_name") or ev.DEFAULT_SERVER_NAME),
        flow=row.get("flow") or ev.DEFAULT_FLOW,
        name=row["name"],
    )
    qr_png = ""
    try:
        qr_png = qr_util.amnezia_qr_png_b64(uri, scale=5)
    except ValueError:
        qr_png = ""
    return {
        "ok": True,
        "client_id": row["id"],
        "client_name": row["name"],
        "tunnel_type": "vless",
        "uuid": row["uuid"],
        "allow_share": bool(row.get("allow_share")),
        "max_sessions": int(row.get("max_sessions") or 0),
        "uri": uri,
        "config": uri,
        "vpn_link": uri,
        "native_config": uri,
        "qr_png": qr_png,
        "server_name": ib.get("server_name"),
        "dest": ib.get("dest"),
        "endpoint_host": host,
        "listen_port": ib.get("listen_port"),
        "public_key": public_key,
        "short_id": short_id,
        "flow": row.get("flow") or ev.DEFAULT_FLOW,
    }


def session_limits(admin_dir: Path) -> dict[str, int]:
    """client_id → max_sessions (0 = unlimited / skip)."""
    out: dict[str, int] = {}
    for row in read_clients(admin_dir):
        if row.get("allow_share"):
            out[row["id"]] = 0
        else:
            out[row["id"]] = int(row.get("max_sessions") or 1)
    return out


def pick_excess_connection_ids(
    connections: list[dict[str, Any]],
    limits: dict[str, int],
    *,
    inbound_tag: str = INBOUND_TAG,
) -> list[str]:
    """Вернуть id коннектов на закрытие (оставить newest в пределах лимита)."""
    by_user: dict[str, list[dict[str, Any]]] = {}
    for conn in connections:
        if not isinstance(conn, dict):
            continue
        meta = conn.get("metadata") or {}
        inbound = str(meta.get("inbound") or meta.get("inboundName") or "").strip()
        if inbound and inbound != inbound_tag:
            continue
        user = str(meta.get("user") or "").strip()
        if not user or user not in limits:
            continue
        max_s = limits[user]
        if max_s <= 0:
            continue
        cid = str(conn.get("id") or "").strip()
        if not cid:
            continue
        src = str(meta.get("sourceIP") or meta.get("sourceIp") or "").strip()
        start = str(conn.get("start") or "")
        by_user.setdefault(user, []).append(
            {"id": cid, "src": src, "start": start},
        )

    kill: list[str] = []
    for user, items in by_user.items():
        max_s = limits.get(user, 1)
        if max_s <= 0:
            continue
        # Unique source IPs: keep newest max_s sources, kill rest.
        by_src: dict[str, list[dict[str, Any]]] = {}
        for item in items:
            by_src.setdefault(item["src"] or item["id"], []).append(item)
        # Sort sources by newest connection start desc
        ranked = sorted(
            by_src.items(),
            key=lambda kv: max((x.get("start") or "") for x in kv[1]),
            reverse=True,
        )
        for src, conns in ranked[max_s:]:
            _ = src
            for c in conns:
                kill.append(c["id"])
    return kill
