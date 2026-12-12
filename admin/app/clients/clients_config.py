"""Amnezia clientsTable names + admin aliases + real IP from wg."""
import ipaddress
import json
import re
import subprocess
import time
from pathlib import Path
from typing import Any

from app.i18n import t
from app.traffic import traffic_policy as tp
from app.clients import client_routes as cr
from app.config.settings import settings

CLIENTS_FILE_NAME = "clients.json"
VPN_IP_HOST_MIN = 1
VPN_IP_HOST_MAX = 253
# "10.8.1.0/24" → "10.8.1." (clients_table_sync / reserved .254)
VPN_SUBNET_PREFIX = (
    str(ipaddress.ip_network(settings.vpn_subnet, strict=False).network_address)
    .rsplit(".", 1)[0]
    + "."
)

DEFAULT_CLIENTS: dict[str, Any] = {
    "aliases": [],
    "client_meta": [],
    "blocks": [],
    "site_blocks": [],
    "client_exits": [],
    "client_routes": [],
    "rate_limits": [],
    "disabled": [],
    "reserved_ips": [],
}

IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
CLIENT_ICON_VALUES = {"computer", "server", "router", "phone"}


def _vpn_from_allowed(allowed: str) -> str:
    """IP из AllowedIPs / clientsTable.allowedIps (предпочитает /32)."""
    for cidr in (allowed or "").split(","):
        raw = cidr.strip()
        if not raw:
            continue
        if "/" in raw:
            ip, prefix = raw.split("/", 1)
            if prefix.strip() != "32":
                continue
        else:
            ip = raw
        ip = ip.strip()
        if IP_RE.match(ip):
            return ip
    return ""


def clients_file(admin_dir: Path) -> Path:
    return admin_dir / CLIENTS_FILE_NAME


from app.clients.clients_live import (  # noqa: E402
    CACHE_TTL_SEC,
    _docker_cat,
    amnezia_clients,
    wg_client_handshake_map,
    wg_plain_dump_path,
    wg_vpn_real_map,
)

def _normalize_reserved_ips(items: list[Any]) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items or []:
        if isinstance(item, str):
            vpn_ip = item.strip()
            client_id = ""
            reserved_at = ""
        elif isinstance(item, dict):
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            client_id = str(item.get("client_id", "")).strip()
            reserved_at = str(item.get("reserved_at", "")).strip()
        else:
            continue
        if not vpn_ip or not IP_RE.match(vpn_ip) or vpn_ip in seen:
            continue
        seen.add(vpn_ip)
        row: dict[str, str] = {"vpn_ip": vpn_ip}
        if client_id:
            row["client_id"] = client_id
        if reserved_at:
            row["reserved_at"] = reserved_at
        cleaned.append(row)
    cleaned.sort(key=lambda row: row["vpn_ip"])
    return cleaned


def read_reserved_ips(admin_dir: Path) -> list[dict[str, str]]:
    return _normalize_reserved_ips(_read_clients_raw(admin_dir).get("reserved_ips", []))


def parse_awg_peer_ips(conf: str) -> set[str]:
    allocated: set[str] = set()
    for match in re.finditer(r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32", conf or ""):
        ip = match.group(1).strip()
        if IP_RE.match(ip):
            allocated.add(ip)
    return allocated


def collect_allocated_vpn_ips(admin_dir: Path) -> set[str]:
    """All VPN IPs that must not be assigned to a new client."""
    allocated = parse_awg_peer_ips(_docker_cat("/opt/amnezia/awg/awg0.conf"))
    allocated |= parse_awg_peer_ips(_docker_cat("/opt/amnezia/awg/wg-plain.conf"))
    net = ipaddress.ip_network(settings.vpn_subnet, strict=False)
    allocated.update(
        {
            str(net.network_address),
            settings.adguard_vip,
            settings.wg_plain_vip,
            settings.admin_vip,
        }
    )

    data = _read_clients_raw(admin_dir)
    for item in _normalize_reserved_ips(data.get("reserved_ips", [])):
        allocated.add(item["vpn_ip"])
    for key in ("aliases", "blocks", "site_blocks", "client_exits", "rate_limits"):
        for item in data.get(key, []) or []:
            if not isinstance(item, dict):
                continue
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            if IP_RE.match(vpn_ip):
                allocated.add(vpn_ip)
    for vpn_ip in data.get("disabled", []) or []:
        ip = str(vpn_ip).strip()
        if IP_RE.match(ip):
            allocated.add(ip)
    for row in amnezia_clients():
        vpn_ip = str(row.get("vpn_ip", "")).strip()
        if IP_RE.match(vpn_ip):
            allocated.add(vpn_ip)
    try:
        from . import wg_clients as wgc

        for row in wgc.list_clients():
            vpn_ip = str(row.get("vpn_ip", "")).strip()
            if IP_RE.match(vpn_ip):
                allocated.add(vpn_ip)
    except Exception:
        pass
    try:
        from . import vless_clients as vc

        for row in vc.read_clients(admin_dir):
            vpn_ip = str(row.get("vpn_ip") or "").strip()
            if IP_RE.match(vpn_ip):
                allocated.add(vpn_ip)
    except Exception:
        pass
    return allocated


def next_free_vpn_ip(allocated: set[str]) -> str:
    net = ipaddress.ip_network(settings.vpn_subnet, strict=False)
    prefix = str(net.network_address).rsplit(".", 1)[0] + "."
    for host in range(VPN_IP_HOST_MIN, VPN_IP_HOST_MAX + 1):
        ip = f"{prefix}{host}"
        if ip not in allocated:
            return ip
    raise RuntimeError(f"no free VPN IPs in {settings.vpn_subnet} pool")


def reserve_vpn_ip(
    admin_dir: Path,
    vpn_ip: str,
    *,
    client_id: str = "",
    reserved_at: str | None = None,
) -> dict[str, Any]:
    from datetime import datetime, timezone

    vpn_ip = (vpn_ip or "").strip()
    if not IP_RE.match(vpn_ip):
        raise ValueError(t("err.vpn_ip"))
    data = _read_clients_raw(admin_dir)
    reserved = _normalize_reserved_ips(data.get("reserved_ips", []))
    if any(row["vpn_ip"] == vpn_ip for row in reserved):
        return read_clients_file(admin_dir)
    row: dict[str, str] = {"vpn_ip": vpn_ip}
    if client_id:
        row["client_id"] = client_id.strip()
    row["reserved_at"] = reserved_at or datetime.now(timezone.utc).isoformat()
    reserved.append(row)
    data["reserved_ips"] = reserved
    return write_clients(admin_dir, data)


def _normalize_aliases(items: list[Any]) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        alias = str(item.get("alias", item.get("name", ""))).strip()
        if not vpn_ip or not IP_RE.match(vpn_ip) or not alias:
            continue
        if vpn_ip in seen:
            continue
        seen.add(vpn_ip)
        cleaned.append({"vpn_ip": vpn_ip, "alias": alias})
    return cleaned


def read_aliases(admin_dir: Path) -> dict[str, str]:
    path = clients_file(admin_dir)
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    aliases = data.get("aliases")
    if aliases is None and data.get("clients"):
        aliases = [
            {"vpn_ip": c.get("vpn_ip"), "alias": c.get("alias")}
            for c in data.get("clients", [])
            if c.get("vpn_ip") and c.get("alias")
        ]
    return {a["vpn_ip"]: a["alias"] for a in _normalize_aliases(aliases or [])}


def read_aliases_file(admin_dir: Path) -> dict[str, Any]:
    return {"aliases": _normalize_aliases(
        [{"vpn_ip": k, "alias": v} for k, v in read_aliases(admin_dir).items()]
    )}


def _normalize_client_meta(items: list[Any]) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key", "")).strip()
        icon = str(item.get("icon", "")).strip().lower()
        if not key or icon not in CLIENT_ICON_VALUES or key in seen:
            continue
        seen.add(key)
        cleaned.append({"key": key, "icon": icon})
    cleaned.sort(key=lambda row: row["key"])
    return cleaned


def _read_clients_raw(admin_dir: Path) -> dict[str, Any]:
    path = clients_file(admin_dir)
    if not path.exists():
        return json.loads(json.dumps(DEFAULT_CLIENTS))
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return json.loads(json.dumps(DEFAULT_CLIENTS))
    if not isinstance(data, dict):
        return json.loads(json.dumps(DEFAULT_CLIENTS))
    if "reserved_ips" not in data:
        data["reserved_ips"] = []
    return data


def read_blocks(admin_dir: Path) -> list[dict[str, Any]]:
    return tp.normalize_blocks(_read_clients_raw(admin_dir).get("blocks", []))


def read_site_blocks(admin_dir: Path) -> list[dict[str, Any]]:
    return tp.normalize_site_blocks(_read_clients_raw(admin_dir).get("site_blocks", []))


def _normalize_client_exits(items: list[Any], admin_dir: Path) -> list[dict[str, str]]:
    from app.routing import routing_config as rc

    choices = rc.route_choices(rc.read_routing(admin_dir))
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        route = str(item.get("exit", item.get("route", ""))).strip().lower()
        all_traffic = bool(item.get("all_traffic"))
        if not vpn_ip or not IP_RE.match(vpn_ip):
            continue
        if route and route not in choices:
            continue
        if not route and not all_traffic:
            continue
        if vpn_ip in seen:
            continue
        seen.add(vpn_ip)
        row = {"vpn_ip": vpn_ip, "exit": route}
        if all_traffic:
            row["all_traffic"] = True
        cleaned.append(row)
    cleaned.sort(key=lambda row: row["vpn_ip"])
    return cleaned


def read_client_exits(admin_dir: Path) -> list[dict[str, str]]:
    return _normalize_client_exits(
        _read_clients_raw(admin_dir).get("client_exits", []),
        admin_dir,
    )


def read_disabled(admin_dir: Path) -> list[str]:
    return tp.normalize_disabled(_read_clients_raw(admin_dir).get("disabled", []))


def read_rate_limits(admin_dir: Path) -> list[dict[str, Any]]:
    return tp.normalize_rate_limits(_read_clients_raw(admin_dir).get("rate_limits", []))


def exits_by_vpn(admin_dir: Path) -> dict[str, str]:
    return {row["vpn_ip"]: row["exit"] for row in read_client_exits(admin_dir)}

def all_traffic_by_vpn(admin_dir: Path) -> dict[str, bool]:
    return {row["vpn_ip"]: True for row in read_client_exits(admin_dir) if row.get("all_traffic")}


def read_clients_file(admin_dir: Path) -> dict[str, Any]:
    data = _read_clients_raw(admin_dir)
    return {
        "aliases": _normalize_aliases(data.get("aliases", [])),
        "client_meta": _normalize_client_meta(data.get("client_meta", [])),
        "blocks": read_blocks(admin_dir),
        "site_blocks": read_site_blocks(admin_dir),
        "client_exits": read_client_exits(admin_dir),
        "client_routes": cr.read_client_routes(admin_dir, data.get("client_routes", [])),
        "rate_limits": read_rate_limits(admin_dir),
        "disabled": read_disabled(admin_dir),
        "reserved_ips": read_reserved_ips(admin_dir),
    }


def write_aliases(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    return write_clients(admin_dir, body)


def write_clients(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    current = read_clients_file(admin_dir)
    aliases = _normalize_aliases(body.get("aliases", current.get("aliases", [])))
    client_meta = _normalize_client_meta(body.get("client_meta", current.get("client_meta", [])))
    blocks = tp.normalize_blocks(body.get("blocks", current.get("blocks", [])))
    site_blocks = tp.normalize_site_blocks(
        body.get("site_blocks", current.get("site_blocks", []))
    )
    client_exits = _normalize_client_exits(
        body.get("client_exits", current.get("client_exits", [])),
        admin_dir,
    )
    client_routes = cr.normalize_client_routes(
        body.get("client_routes", current.get("client_routes", [])),
        admin_dir,
    )
    disabled = tp.normalize_disabled(body.get("disabled", current.get("disabled", [])))
    rate_limits = tp.normalize_rate_limits(body.get("rate_limits", current.get("rate_limits", [])))
    reserved_ips = _normalize_reserved_ips(
        body.get("reserved_ips", current.get("reserved_ips", []))
    )
    normalized = {
        "aliases": aliases,
        "client_meta": client_meta,
        "blocks": blocks,
        "site_blocks": site_blocks,
        "client_exits": client_exits,
        "client_routes": client_routes,
        "rate_limits": rate_limits,
        "disabled": disabled,
        "reserved_ips": reserved_ips,
    }
    clients_file(admin_dir).write_text(
        json.dumps(normalized, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return normalized


def _display_name(amnezia_name: str, alias: str) -> str:
    return alias or amnezia_name


def _icon_for(meta_by_key: dict[str, str], *, vpn_ip: str = "", client_id: str = "") -> str:
    """Иконка по vpn_ip (основной ключ AWG/WG) или client_id (VLESS)."""
    return meta_by_key.get(vpn_ip) or meta_by_key.get(client_id) or "computer"


def list_merged_clients(admin_dir: Path) -> list[dict[str, str]]:
    aliases = read_aliases(admin_dir)
    meta_by_key = {
        row["key"]: row["icon"]
        for row in read_clients_file(admin_dir).get("client_meta", [])
        if row.get("key") and row.get("icon")
    }
    block_map = tp.blocks_by_vpn(read_blocks(admin_dir))
    site_map = tp.site_blocks_by_vpn(read_site_blocks(admin_dir))
    exit_map = exits_by_vpn(admin_dir)
    full_map = all_traffic_by_vpn(admin_dir)
    routes_map = cr.routes_by_vpn(cr.read_client_routes(admin_dir))
    rate_map = tp.rate_limits_by_vpn(read_rate_limits(admin_dir))
    disabled_set = set(read_disabled(admin_dir))
    wg_map = wg_vpn_real_map()
    hs_map = wg_client_handshake_map()
    merged: list[dict[str, str]] = []
    seen_vpn: set[str] = set()
    updated_at_unix = (
        int(clients_file(admin_dir).stat().st_mtime)
        if clients_file(admin_dir).exists()
        else None
    )

    def _handshake_fields(vpn_ip: str) -> dict[str, Any]:
        hs = hs_map.get(vpn_ip, {}) if vpn_ip else {}
        return {
            "handshake_age_sec": hs.get("handshake_age_sec"),
            "latest_handshake_unix": hs.get("latest_handshake_unix"),
        }

    try:
        from . import wg_clients as wgc

        wg_rows = wgc.list_clients()
    except Exception:
        wg_rows = []

    for item in amnezia_clients():
        vpn_ip = item.get("vpn_ip", "")
        amnezia_name = item.get("amnezia_name", "")
        alias = aliases.get(vpn_ip, "") if vpn_ip else ""
        row = {
            "client_id": item.get("client_id", ""),
            "amnezia_name": amnezia_name,
            "vpn_ip": vpn_ip,
            "alias": alias,
            "display_name": _display_name(amnezia_name, alias),
            "client_icon": _icon_for(
                meta_by_key,
                vpn_ip=vpn_ip,
                client_id=str(item.get("client_id") or ""),
            ),
            "real_ip": wg_map.get(vpn_ip, "") if vpn_ip else "",
            "blocked_protocols": block_map.get(vpn_ip, []),
            "blocked_sites": site_map.get(vpn_ip, []),
            "client_exit": exit_map.get(vpn_ip, ""),
            "client_exit_all_traffic": bool(full_map.get(vpn_ip)),
            "client_routes": routes_map.get(vpn_ip, []),
            "rate_limit_download": rate_map.get(vpn_ip, {}).get("download_mbit"),
            "rate_limit_upload": rate_map.get(vpn_ip, {}).get("upload_mbit"),
            "enabled": vpn_ip not in disabled_set if vpn_ip else True,
            "tunnel_type": "amnezia",
            "updated_at_unix": updated_at_unix,
            **_handshake_fields(vpn_ip),
        }
        merged.append(row)
        if vpn_ip:
            seen_vpn.add(vpn_ip)

    for item in wg_rows:
        vpn_ip = item.get("vpn_ip", "")
        if vpn_ip and vpn_ip in seen_vpn:
            continue
        amnezia_name = item.get("amnezia_name", "")
        alias = aliases.get(vpn_ip, "") if vpn_ip else ""
        merged.append(
            {
                "client_id": item.get("client_id", ""),
                "amnezia_name": amnezia_name,
                "vpn_ip": vpn_ip,
                "alias": alias,
                "display_name": _display_name(amnezia_name, alias),
                "client_icon": _icon_for(
                    meta_by_key,
                    vpn_ip=vpn_ip,
                    client_id=str(item.get("client_id") or ""),
                ),
                "real_ip": wg_map.get(vpn_ip, "") if vpn_ip else "",
                "blocked_protocols": block_map.get(vpn_ip, []),
                "blocked_sites": site_map.get(vpn_ip, []),
                "client_exit": exit_map.get(vpn_ip, ""),
            "client_exit_all_traffic": bool(full_map.get(vpn_ip)),
            "client_routes": routes_map.get(vpn_ip, []),
                "rate_limit_download": rate_map.get(vpn_ip, {}).get("download_mbit"),
                "rate_limit_upload": rate_map.get(vpn_ip, {}).get("upload_mbit"),
                "enabled": vpn_ip not in disabled_set if vpn_ip else True,
                "tunnel_type": "wireguard",
                "updated_at_unix": updated_at_unix,
                **_handshake_fields(vpn_ip),
            }
        )
        if vpn_ip:
            seen_vpn.add(vpn_ip)

    for item in read_reserved_ips(admin_dir):
        vpn_ip = item.get("vpn_ip", "")
        if not vpn_ip or vpn_ip in seen_vpn:
            continue
        merged.append(
            {
                "client_id": item.get("client_id", ""),
                "amnezia_name": "",
                "vpn_ip": vpn_ip,
                "alias": aliases.get(vpn_ip, ""),
                "display_name": aliases.get(vpn_ip) or t("clients.reserve", vpn_ip=vpn_ip),
                "client_icon": _icon_for(
                    meta_by_key,
                    vpn_ip=vpn_ip,
                    client_id=str(item.get("client_id") or ""),
                ),
                "real_ip": wg_map.get(vpn_ip, ""),
                "blocked_protocols": block_map.get(vpn_ip, []),
                "blocked_sites": site_map.get(vpn_ip, []),
                "client_exit": exit_map.get(vpn_ip, ""),
            "client_exit_all_traffic": bool(full_map.get(vpn_ip)),
            "client_routes": routes_map.get(vpn_ip, []),
                "rate_limit_download": rate_map.get(vpn_ip, {}).get("download_mbit"),
                "rate_limit_upload": rate_map.get(vpn_ip, {}).get("upload_mbit"),
                "enabled": False,
                "reserved": True,
                "tunnel_type": "amnezia",
                "updated_at_unix": updated_at_unix,
                **_handshake_fields(vpn_ip),
            }
        )
        seen_vpn.add(vpn_ip)

    try:
        from . import vless_clients as vc

        for row in vc.list_client_rows(admin_dir):
            merged.append(row)
    except Exception:
        pass

    merged.sort(key=lambda r: (r.get("display_name") or r.get("vpn_ip") or "").lower())
    return merged


def live_client_vpn_ips(admin_dir: Path) -> set[str]:
    """VPN IPs that still belong to a real peer or an explicit reservation."""
    live: set[str] = set()
    for item in amnezia_clients():
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if IP_RE.match(vpn_ip):
            live.add(vpn_ip)
    try:
        from . import wg_clients as wgc

        for row in wgc.list_clients():
            vpn_ip = str(row.get("vpn_ip", "")).strip()
            if IP_RE.match(vpn_ip):
                live.add(vpn_ip)
    except Exception:
        pass
    for item in read_reserved_ips(admin_dir):
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if IP_RE.match(vpn_ip):
            live.add(vpn_ip)
    return live


def prune_orphan_client_meta(admin_dir: Path) -> bool:
    """Drop aliases/blocks/etc for VPN IPs that no longer have a peer or reservation."""
    data = read_clients_file(admin_dir)
    live = live_client_vpn_ips(admin_dir)
    # Peers temporarily invisible (docker/host-agent blip) → empty live would wipe all policy.
    if not live:
        return False

    def keep_ip_rows(items: list[Any]) -> list[Any]:
        kept: list[Any] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            if vpn_ip in live:
                kept.append(item)
        return kept

    aliases = keep_ip_rows(data.get("aliases", []))
    blocks = keep_ip_rows(data.get("blocks", []))
    site_blocks = keep_ip_rows(data.get("site_blocks", []))
    client_exits = keep_ip_rows(data.get("client_exits", []))
    client_routes = keep_ip_rows(data.get("client_routes", []))
    rate_limits = keep_ip_rows(data.get("rate_limits", []))
    disabled = [
        ip
        for ip in (data.get("disabled") or [])
        if isinstance(ip, str) and ip.strip() in live
    ]

    changed = (
        aliases != data.get("aliases", [])
        or _normalize_client_meta(data.get("client_meta", [])) != data.get("client_meta", [])
        or blocks != data.get("blocks", [])
        or site_blocks != data.get("site_blocks", [])
        or client_exits != data.get("client_exits", [])
        or client_routes != data.get("client_routes", [])
        or rate_limits != data.get("rate_limits", [])
        or disabled != list(data.get("disabled") or [])
    )
    if not changed:
        return False

    data["aliases"] = aliases
    data["client_meta"] = _normalize_client_meta(data.get("client_meta", []))
    data["blocks"] = blocks
    data["site_blocks"] = site_blocks
    data["client_exits"] = client_exits
    data["client_routes"] = client_routes
    data["rate_limits"] = rate_limits
    data["disabled"] = disabled
    write_clients(admin_dir, data)
    return True


def _wg_plain_name_by_vpn(admin_dir: Path, vpn_ip: str) -> str:
    path = admin_dir / "wg_clients.json"
    if not path.exists():
        return ""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return ""
    if not isinstance(data, list):
        return ""
    for item in data:
        if not isinstance(item, dict):
            continue
        if str(item.get("vpn_ip", "")).strip() == vpn_ip:
            return str(item.get("name", "")).strip()
    return ""


def resolve_source(admin_dir: Path, vpn_ip: str) -> dict[str, str]:
    vpn_ip = (vpn_ip or "").strip()
    wg_map = wg_vpn_real_map()
    aliases = read_aliases(admin_dir)

    amnezia_name = ""
    for item in amnezia_clients():
        if item.get("vpn_ip") == vpn_ip:
            amnezia_name = item.get("amnezia_name", "")
            break
    if not amnezia_name:
        amnezia_name = _wg_plain_name_by_vpn(admin_dir, vpn_ip)

    alias = aliases.get(vpn_ip, "")
    display = _display_name(amnezia_name, alias)
    real_ip = wg_map.get(vpn_ip, "")

    return {
        "source_vpn": vpn_ip,
        "source_real": real_ip,
        "source_name": display,
        "source_amnezia_name": amnezia_name,
        "source_alias": alias,
        "source": real_ip or vpn_ip,
    }


def read_clients(admin_dir: Path) -> dict[str, Any]:
    return read_clients_file(admin_dir)


def write_clients_payload(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    payload: dict[str, Any] = {}
    if "aliases" in body:
        payload["aliases"] = body.get("aliases", [])
    elif "clients" in body:
        payload["aliases"] = [
            {"vpn_ip": c.get("vpn_ip"), "alias": c.get("alias", c.get("name"))}
            for c in body.get("clients", [])
            if c.get("vpn_ip") and (c.get("alias") or c.get("name"))
        ]
    if "blocks" in body:
        payload["blocks"] = body.get("blocks", [])
    if "client_meta" in body:
        payload["client_meta"] = body.get("client_meta", [])
    if "site_blocks" in body:
        payload["site_blocks"] = body.get("site_blocks", [])
    if "client_exits" in body:
        payload["client_exits"] = body.get("client_exits", [])
    if "client_routes" in body:
        payload["client_routes"] = body.get("client_routes", [])
    if "disabled" in body:
        payload["disabled"] = body.get("disabled", [])
    if "rate_limits" in body:
        payload["rate_limits"] = body.get("rate_limits", [])
    if not payload:
        return write_clients(admin_dir, body)
    current = read_clients_file(admin_dir)
    current.update(payload)
    return write_clients(admin_dir, current)


def list_clients_with_status(admin_dir: Path) -> list[dict[str, str]]:
    return list_merged_clients(admin_dir)

def _normalize_client_routes(items, admin_dir):
    return cr.normalize_client_routes(items, admin_dir)
