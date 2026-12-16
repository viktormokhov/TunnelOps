"""Dashboard and traffic summary APIs."""
from datetime import date, datetime, timezone

from app.clients import clients_config as cc
from app.config.settings import settings
from app.exits import exit_tunnel as et
from app.routing import route_resolver as rr
from app.routing import routing_config as rc
from app.traffic import system_health as sh
from app.traffic import traffic_stats as ts

from . import _common
from ._common import ensure_admin_files, read_lines
from .routing_events import parse_routing_events

def get_traffic_stats() -> dict:
    ensure_admin_files()
    return ts.collect_traffic_stats(_common.ADMIN_DIR)

def get_traffic_live() -> dict:
    from datetime import datetime, timezone
    ensure_admin_files()
    return {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "interfaces": ts.sample_interface_rates(_common.ADMIN_DIR),
    }



def test_route(domain: str, vpn_ip: str | None = None) -> dict:
    ensure_admin_files()
    try:
        return rr.resolve_domain_route(
            domain=domain,
            vpn_ip=vpn_ip,
            config_path=_common.CONFIG_FILE,
            admin_dir=_common.ADMIN_DIR,
            geo_file=_common.GEO_FILE,
        )
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}


def get_dashboard() -> dict:
    from datetime import datetime, timezone

    ensure_admin_files()
    routing = rc.read_routing(_common.ADMIN_DIR)
    exits = rc.exits_list(routing)
    interfaces = [row["interface"] for row in exits if row.get("interface")]
    tunnel_status = et.all_tunnel_statuses(interfaces)
    unhealthy = et.unhealthy_outbounds_for_routing(routing, admin_dir=_common.ADMIN_DIR)
    handshake_map = cc.wg_client_handshake_map()
    traffic = ts.collect_traffic_stats(_common.ADMIN_DIR)
    traffic_by_vpn = {row["vpn_ip"]: row for row in traffic.get("clients", [])}

    exit_rows = []
    for spec in exits:
        iface = spec.get("interface", "")
        outbound = spec.get("outbound", "")
        proto = str(spec.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            tunnel = spec.get("tunnel") if isinstance(spec.get("tunnel"), dict) else {}
            endpoint = str(tunnel.get("endpoint") or "")
            # unhealthy_outbounds already TCP-probes vless; don't dial twice per refresh.
            healthy = bool(endpoint) and outbound not in unhealthy
            row = {
                "id": spec["id"],
                "label": spec["label"],
                "outbound": outbound,
                "interface": iface,
                "protocol": proto,
                "transport": spec.get("transport") or "tcp",
                "builtin": bool(spec.get("builtin")),
                "healthy": healthy,
                "handshake_age_sec": None,
                "latest_handshake": "",
                "endpoint": endpoint,
                "unhealthy_routing": outbound in unhealthy,
            }
            if spec.get("color"):
                row["color"] = spec["color"]
            if spec.get("flag"):
                row["flag"] = spec["flag"]
            exit_rows.append(row)
            continue
        status = tunnel_status.get(iface, et.parse_wg_show(iface, ""))
        row = {
            "id": spec["id"],
            "label": spec["label"],
            "outbound": outbound,
            "interface": iface,
            "protocol": proto,
            "transport": spec.get("transport") or "udp",
            "builtin": bool(spec.get("builtin")),
            "healthy": bool(status.get("healthy")),
            "handshake_age_sec": status.get("handshake_age_sec"),
            "latest_handshake": status.get("latest_handshake", ""),
            "endpoint": status.get("endpoint", ""),
            "unhealthy_routing": outbound in unhealthy,
        }
        if spec.get("color"):
            row["color"] = spec["color"]
        if spec.get("flag"):
            row["flag"] = spec["flag"]
        exit_rows.append(row)

    client_rows = []
    for row in cc.list_merged_clients(_common.ADMIN_DIR):
        vpn_ip = row.get("vpn_ip", "")
        if not vpn_ip:
            continue
        hs = handshake_map.get(vpn_ip, {})
        traffic_row = traffic_by_vpn.get(vpn_ip, {})
        day = (traffic_row.get("periods") or {}).get("day") or {}
        client_rows.append(
            {
                "name": row.get("display_name") or row.get("amnezia_name") or vpn_ip,
                "vpn_ip": vpn_ip,
                "real_ip": row.get("real_ip", ""),
                "enabled": row.get("enabled", True),
                "client_exit": row.get("client_exit", ""),
                "handshake_age_sec": hs.get("handshake_age_sec"),
                "latest_handshake_unix": hs.get("latest_handshake_unix"),
                "traffic_day_rx": day.get("rx", 0),
                "traffic_day_tx": day.get("tx", 0),
                "traffic_day_total": day.get("total", 0),
            }
        )
    client_rows.sort(key=lambda item: item["name"].lower())

    return {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "default_exit": routing["default_exit"],
        "exits": exit_rows,
        "clients": client_rows,
        "clients_count": len(client_rows),
        "exits_healthy": sum(1 for row in exit_rows if row["healthy"]),
        "exits_total": len(exit_rows),
        "routing_policy": {
            "geo_blocked": len(read_lines(_common.GEO_FILE)),
            "ip_cidr_routes": len(routing.get("ip_cidr_routes", [])),
            "domain_routes": len(routing.get("domain_routes", [])),
            "client_routes": len(cc.read_clients(_common.ADMIN_DIR).get("client_routes", [])),
        },
        "health": sh.collect_system_health(exits=exit_rows),
    }


def stats() -> dict:
    ensure_admin_files()
    routing = rc.read_routing(_common.ADMIN_DIR)
    events, _ = parse_routing_events(day=date.today())
    return {
        "geo_blocked": len(read_lines(_common.GEO_FILE)),
        "default_exit": routing["default_exit"],
        "domain_routes": len(routing["domain_routes"]),
        "recent_direct": sum(1 for e in events if e.get("route") == "direct"),
    }
