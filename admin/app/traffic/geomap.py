"""Снимок узлов/рёбер для Monitoring → Geo Map."""

import re
import socket
from pathlib import Path
from typing import Any

from app.clients import clients_config as cc
from app.config.settings import settings
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc
from app.traffic import dest_geo as dg

ONLINE_MAX_AGE_SEC = 300
_IPV4_RE = re.compile(r"(\d{1,3}(?:\.\d{1,3}){3})")


def _endpoint_host(endpoint: str) -> str:
    text = (endpoint or "").strip()
    if not text:
        return ""
    if text.startswith("["):
        end = text.find("]")
        return text[1:end] if end > 1 else text
    if text.count(":") == 1:
        return text.split(":", 1)[0].strip()
    return text


def host_to_public_ip(host_or_endpoint: str) -> str | None:
    """IPv4 из endpoint/host; DNS resolve при необходимости."""
    host = _endpoint_host(host_or_endpoint)
    if not host:
        return None
    m = _IPV4_RE.fullmatch(host) or _IPV4_RE.search(host)
    if m and dg.is_public_ip(m.group(1)):
        return m.group(1)
    try:
        ip = socket.gethostbyname(host)
    except OSError:
        return None
    return ip if dg.is_public_ip(ip) else None


def _coords(geo: dict[str, Any] | None) -> tuple[float, float] | None:
    if not geo:
        return None
    try:
        return float(geo["lat"]), float(geo["lon"])
    except (KeyError, TypeError, ValueError):
        return None


def collect_geomap() -> dict[str, Any]:
    """enter + exits + online clients с lat/lon и рёбрами."""
    admin = Path(settings.sing_box_dir) / "admin"
    admin.mkdir(parents=True, exist_ok=True)
    routing = rc.read_routing(admin)
    exits = rc.exits_list(routing)

    enter_ip = ""
    try:
        from app.exits.exit_provision_remote import enter_public_ip

        enter_ip = enter_public_ip()
    except Exception:
        enter_ip = ""

    ifaces = [
        str(row.get("interface") or "").strip()
        for row in exits
        if str(row.get("interface") or "").strip()
    ]
    tunnel_status = et.all_tunnel_statuses(ifaces) if ifaces else {}

    exit_ips: dict[str, str] = {}
    for row in exits:
        tunnel = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else {}
        iface = str(row.get("interface") or "").strip()
        live = tunnel_status.get(iface) or {}
        endpoint = str(
            tunnel.get("endpoint")
            or live.get("endpoint")
            or row.get("endpoint")
            or ""
        ).strip()
        ip = host_to_public_ip(endpoint)
        if ip:
            exit_ips[str(row.get("id") or "")] = ip

    clients_out: list[dict[str, Any]] = []
    client_ips: dict[str, str] = {}
    for row in cc.list_merged_clients(admin):
        if row.get("enabled") is False:
            continue
        real_ip = str(row.get("real_ip") or "").strip()
        if not real_ip or not dg.is_public_ip(real_ip):
            continue
        age = row.get("handshake_age_sec")
        try:
            age_f = float(age) if age is not None else None
        except (TypeError, ValueError):
            age_f = None
        # Роутеры/пиры с редким handshake тоже на карте (last known real_ip).
        online = age_f is not None and age_f < ONLINE_MAX_AGE_SEC
        key = str(row.get("vpn_ip") or row.get("client_id") or real_ip)
        client_ips[key] = real_ip
        exit_id = str(row.get("client_exit") or "").strip().lower()
        clients_out.append(
            {
                "id": key,
                "label": str(
                    row.get("display_name")
                    or row.get("amnezia_name")
                    or key
                ),
                "ip": real_ip,
                "kind": "client",
                "online": online,
                "handshake_age_sec": age_f,
                "exit_id": exit_id,
            }
        )

    lookup_ips = [enter_ip] if enter_ip else []
    lookup_ips.extend(exit_ips.values())
    lookup_ips.extend(client_ips.values())
    geo = dg.enrich_ips(admin, lookup_ips)

    nodes: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []

    def push(
        *,
        nid: str,
        label: str,
        kind: str,
        ip: str,
        color: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        info = geo.get(ip) or {}
        coords = _coords(info)
        item: dict[str, Any] = {
            "id": nid,
            "label": label,
            "kind": kind,
            "ip": ip,
            "country": info.get("country") or "",
            "country_code": info.get("country_code") or "",
            "lat": coords[0] if coords else None,
            "lon": coords[1] if coords else None,
        }
        if color:
            item["color"] = color
        if extra:
            item.update(extra)
        if coords:
            nodes.append(item)
        else:
            unresolved.append(item)

    if enter_ip:
        enter_geo = geo.get(enter_ip) or {}
        enter_label = str(enter_geo.get("country") or "").strip() or "Enter"
        enter_cc = str(enter_geo.get("country_code") or "").strip().lower()
        enter_extra: dict[str, Any] = {}
        if len(enter_cc) == 2 and enter_cc.isalpha():
            enter_extra["flag"] = enter_cc
            enter_extra["country_code"] = enter_cc
        push(
            nid="enter",
            label=enter_label,
            kind="enter",
            ip=enter_ip,
            color="#38bdf8",
            extra=enter_extra or None,
        )

    for row in exits:
        eid = str(row.get("id") or "")
        iface = str(row.get("interface") or "").strip()
        live = tunnel_status.get(iface) or {}
        proto = str(row.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            tunnel = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else {}
            endpoint = str(
                (tunnel or {}).get("endpoint")
                or row.get("endpoint")
                or ""
            ).strip()
            if endpoint:
                from app.exits import exit_vless as ev

                healthy = ev.tcp_endpoint_reachable(endpoint, timeout=1.5)
            else:
                healthy = False
        else:
            healthy = bool(live.get("healthy")) if iface else False
        ip = exit_ips.get(eid, "")
        if not ip:
            unresolved.append(
                {
                    "id": eid or row.get("label") or "exit",
                    "label": str(row.get("label") or eid),
                    "kind": "exit",
                    "ip": "",
                    "lat": None,
                    "lon": None,
                    "online": False,
                    "healthy": False,
                }
            )
            continue
        base_color = str(row.get("color") or "#4ade80")
        flag = str(row.get("flag") or "").strip().lower()
        extra = {
            "exit_id": eid,
            "protocol": row.get("protocol") or "",
            "online": healthy,
            "healthy": healthy,
            "handshake_age_sec": live.get("handshake_age_sec"),
        }
        if len(flag) == 2 and flag.isalpha():
            extra["flag"] = flag
            extra["country_code"] = flag
        push(
            nid=f"exit:{eid}",
            label=str(row.get("label") or eid),
            kind="exit",
            ip=ip,
            color=base_color if healthy else "#64748b",
            extra=extra,
        )

    default_exit = str(
        routing.get("default_exit") or rc.pick_exit_id(routing) or ""
    ).strip().lower()

    for c in clients_out:
        online = bool(c.get("online"))
        exit_id = str(c.get("exit_id") or default_exit or "").strip().lower()
        push(
            nid=f"client:{c['id']}",
            label=c["label"],
            kind="client",
            ip=c["ip"],
            color="#a78bfa" if online else "#64748b",
            extra={
                "online": online,
                "handshake_age_sec": c.get("handshake_age_sec"),
                "exit_id": exit_id,
            },
        )

    node_ids = {n["id"] for n in nodes}
    edges: list[dict[str, str]] = []
    if "enter" in node_ids:
        for n in nodes:
            if n["kind"] == "exit":
                edges.append(
                    {
                        "from": "enter",
                        "to": n["id"],
                        "kind": "tunnel" if n.get("healthy", n.get("online")) else "tunnel-off",
                    }
                )
            elif n["kind"] == "client":
                edges.append(
                    {
                        "from": n["id"],
                        "to": "enter",
                        "kind": "client" if n.get("online") else "client-off",
                    }
                )

    return {
        "enter_ip": enter_ip,
        "default_exit": default_exit,
        "nodes": nodes,
        "unresolved": unresolved,
        "edges": edges,
    }
