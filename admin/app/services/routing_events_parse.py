"""Парсинг routing journal / Clash + decorate/filter."""

import json
import re
import socket
import subprocess
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.clients import clients_config as cc
from app.config.settings import settings
from app.routing import routing_config as rc
from app.routing import routing_log as rl

from app.services import _common

TS_RE = re.compile(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})")
CONN_ID_RE = re.compile(r"\[(\d+)\s")
INBOUND_FROM_RE = re.compile(
    r"inbound/tun\[tun-in\]: inbound (?:packet )?connection from (?P<source>\S+)",
    re.I,
)
INBOUND_TO_RE = re.compile(
    r"inbound/tun\[tun-in\]: inbound (?:packet )?connection to (?P<dest>\S+)(?: \[(?P<domain>[^\]]+)\])?",
    re.I,
)
OUTBOUND_RE = re.compile(
    r"outbound/[^[]+\[(?P<outbound>[^\]]+)\]: outbound (?:packet )?connection(?: to (?P<dest>\S+))?(?: \[(?P<domain>[^\]]+)\])?",
    re.I,
)
# Failed dials: "open connection to X using outbound/vless[exit-spain]: ..."
OUTBOUND_USING_RE = re.compile(
    r"(?:open connection to (?P<dest>\S+) )?using outbound/[^[]+\[(?P<outbound>[^\]]+)\]",
    re.I,
)

_dns_cache: dict[str, str] = {}

P2P_PORTS = {
    6881, 6882, 6883, 6884, 6885, 6886, 6887, 6888, 6889,
    6969, 51413, 8999, 36523, 1337, 4662, 4672, 411, 412,
}

def _parse_day(day: str | None) -> date | None:
    if not day:
        return None
    try:
        return datetime.strptime(day, "%Y-%m-%d").date()
    except ValueError:
        return None


def _routing_tz() -> ZoneInfo:
    try:
        return ZoneInfo(settings.routing_timezone)
    except Exception:
        return ZoneInfo("UTC")


def _utc_dt_from_log_ts(ts: str) -> datetime | None:
    raw = str(ts or "").strip()
    if not raw:
        return None
    try:
        return datetime.strptime(raw[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _utc_dt_from_iso(ts: str) -> datetime | None:
    raw = str(ts or "").strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def _format_local_time(dt: datetime) -> str:
    return dt.astimezone(_routing_tz()).strftime("%Y-%m-%d %H:%M:%S")


def _stamp_event_time(event: dict, *, utc_dt: datetime | None = None) -> None:
    if utc_dt is None:
        if event.get("time_iso"):
            utc_dt = _utc_dt_from_iso(str(event["time_iso"]))
        else:
            utc_dt = _utc_dt_from_log_ts(str(event.get("time", "")))
    if utc_dt is None:
        return
    if utc_dt.tzinfo is None:
        utc_dt = utc_dt.replace(tzinfo=timezone.utc)
    event["time_sort"] = utc_dt.timestamp()
    event["time"] = _format_local_time(utc_dt)


def _localize_event_times(events: list[dict]) -> None:
    for event in events:
        if event.get("time_iso"):
            _stamp_event_time(event)
            continue
        raw_sort = event.get("time_sort")
        if isinstance(raw_sort, (int, float)):
            _stamp_event_time(
                event, utc_dt=datetime.fromtimestamp(float(raw_sort), tz=timezone.utc)
            )
            continue
        utc_dt = _utc_dt_from_log_ts(str(event.get("time", "")))
        if utc_dt:
            _stamp_event_time(event, utc_dt=utc_dt)


def _docker_logs(
    day: date | None = None,
    lines: int | None = None,
    *,
    since_minutes: int | None = None,
) -> tuple[str, str | None]:
    tail = lines or settings.log_tail_lines
    cmd = ["docker", "logs", settings.docker_container, "--tail", str(tail)]
    if day:
        start = datetime.combine(day, datetime.min.time())
        end = start + timedelta(days=1)
        cmd.extend(["--since", start.isoformat(), "--until", end.isoformat()])
    elif since_minutes:
        cmd.extend(["--since", f"{since_minutes}m"])
    else:
        cmd.extend(["--since", "24h"])
    try:
        from app.infra import dockerutil

        r = dockerutil.run(cmd, timeout=60)
        text = (r.stdout or "") + (r.stderr or "")
        if r.returncode != 0 and not text.strip():
            return "", f"docker logs exit {r.returncode}: {r.stderr.strip()[:200]}"
        return text, None
    except Exception as e:
        return "", str(e)


def _extract_ip(dest: str) -> str:
    if not dest or dest == "?":
        return ""
    host = dest.rsplit(":", 1)[0]
    if host.startswith("["):
        host = host[1:-1]
    return host


def parse_clash_routing_events() -> list[dict]:
    """Live active connections from sing-box clash API (freshest routing view)."""
    url = f"{settings.clash_api_url.rstrip('/')}/connections"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {settings.clash_api_secret}"})
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return []

    routing = rc.read_routing(_common.ADMIN_DIR)
    events: list[dict] = []
    for conn in data.get("connections", []):
        meta = conn.get("metadata") or {}
        src_ip = (meta.get("sourceIP") or meta.get("sourceIp") or "").strip()
        dst_ip = (meta.get("destinationIP") or meta.get("destinationIp") or "").strip()
        dst_port = meta.get("destinationPort") or ""
        if not src_ip or not dst_ip or not dst_port:
            continue
        chains = conn.get("chains") or []
        outbound_tag = chains[-1] if chains else "direct"
        route = rc.route_from_outbound(str(outbound_tag), routing)
        host = (meta.get("host") or "").strip().rstrip(".")
        dest = f"{dst_ip}:{dst_port}"
        src_port = meta.get("sourcePort") or ""
        source_raw = f"{src_ip}:{src_port}" if src_port else src_ip
        network = str(meta.get("network") or "tcp").strip().lower()
        start = str(conn.get("start") or "").strip()
        event = {
            "time_iso": start,
            "source_vpn": src_ip,
            "source_raw": source_raw,
            "destination": dest,
            "ip": dst_ip,
            "sniffed": host if host and not host.replace(".", "").isdigit() else "",
            "dns": host,
            "route": route,
            "traffic_type": _infer_traffic_type(dest, host, host, network),
            "_clash_live": True,
        }
        if start:
            _stamp_event_time(event)
        events.append(event)
    return rl.sort_events_desc(events)


def _clash_connections() -> tuple[dict[str, str], dict[str, str], dict[str, dict[str, str]]]:
    url = f"{settings.clash_api_url.rstrip('/')}/connections"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {settings.clash_api_secret}"})
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return {}, {}, {}

    hosts: dict[str, str] = {}
    sources: dict[str, str] = {}
    traffic: dict[str, dict[str, str]] = {}
    for conn in data.get("connections", []):
        meta = conn.get("metadata") or {}
        host = (meta.get("host") or meta.get("destination") or "").strip()
        ip = meta.get("destinationIP") or meta.get("destinationIp") or ""
        port = meta.get("destinationPort") or ""
        if not ip or not port:
            continue
        key = f"{ip}:{port}"
        if host and not host.replace(".", "").isdigit():
            hosts[key] = host.rstrip(".")
        src_ip = (meta.get("sourceIP") or meta.get("sourceIp") or "").strip()
        src_port = (meta.get("sourcePort") or "").strip()
        if src_ip:
            sources[key] = f"{src_ip}:{src_port}" if src_port else src_ip
        traffic[key] = {
            "network": str(meta.get("network") or "").strip().lower(),
            "host": host.rstrip(".") if host else "",
            "rule": str(conn.get("rule") or "").strip(),
        }
    return hosts, sources, traffic


def _routing_event_usable(e: dict) -> bool:
    dest = (e.get("destination") or "").strip()
    if not dest or dest == "?":
        return False
    src = (e.get("source_raw") or e.get("source_vpn") or "").strip()
    return bool(src)


def _infer_traffic_type(dest: str, sniffed: str, host: str, network: str) -> str:
    port = ""
    if dest and ":" in dest:
        port = dest.rsplit(":", 1)[-1]
    try:
        port_num = int(port)
    except ValueError:
        port_num = 0

    if sniffed or (host and not host.replace(".", "").isdigit()):
        if port_num in (443, 8443):
            return "HTTPS"
        if port_num == 80:
            return "HTTP"
        return "TLS"
    if port_num == 53:
        return "DNS"
    if port_num in P2P_PORTS:
        return "P2P"
    return (network or "tcp").upper()


def _format_source(raw: str) -> str:
    if not raw:
        return ""
    host = raw.rsplit(":", 1)[0]
    if host.startswith("["):
        host = host[1:-1]
    return host


def _resolve_domain(
    ip: str,
    dest: str,
    sniffed: str,
    clash_hosts: dict[str, str],
    *,
    allow_reverse_dns: bool = False,
) -> str:
    if sniffed:
        return sniffed.rstrip(".")
    if dest in clash_hosts:
        return clash_hosts[dest]
    if allow_reverse_dns:
        return lookup_dns(ip)
    return ""


def lookup_dns(ip: str) -> str:
    if not ip:
        return ""
    if ip in _dns_cache:
        return _dns_cache[ip]
    try:
        name, _, _ = socket.gethostbyaddr(ip)
        name = name.rstrip(".")
    except OSError:
        name = ""
    _dns_cache[ip] = name
    return name


def parse_routing_events(
    raw: str | None = None,
    *,
    day: date | None = None,
    resolve_dns: bool = False,
) -> tuple[list[dict], str | None]:
    err: str | None = None
    if raw is None:
        raw, err = _docker_logs(day=day)

    events: list[dict] = []
    conn_sources: dict[str, str] = {}
    conn_dests: dict[str, str] = {}
    conn_domains: dict[str, str] = {}

    for line in (raw or "").splitlines():
        if "outbound/" not in line and "inbound/tun" not in line:
            continue

        ts_match = TS_RE.search(line)
        ts = ts_match.group(1) if ts_match else datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        conn_match = CONN_ID_RE.search(line)
        conn_id = conn_match.group(1) if conn_match else ""

        inbound_from = INBOUND_FROM_RE.search(line)
        if inbound_from and conn_id:
            conn_sources[conn_id] = inbound_from.group("source")
            continue

        inbound_to = INBOUND_TO_RE.search(line)
        if inbound_to and conn_id:
            conn_dests[conn_id] = inbound_to.group("dest")
            domain = (inbound_to.group("domain") or "").strip()
            if domain:
                conn_domains[conn_id] = domain
            continue

        outbound = OUTBOUND_RE.search(line) or OUTBOUND_USING_RE.search(line)
        if outbound:
            if not conn_id:
                continue
            tag = outbound.group("outbound")
            dest = (outbound.groupdict().get("dest") or conn_dests.get(conn_id, "") or "").strip()
            source = conn_sources.get(conn_id, "")
            if not dest and source and "packet connection" in line.lower():
                dest = "udp:*"
            if not dest:
                continue
            sniffed = (outbound.groupdict().get("domain") or conn_domains.get(conn_id, "") or "").strip()
            route = rc.route_from_outbound(tag, rc.read_routing(_common.ADMIN_DIR))
            ip = _extract_ip(dest) if dest != "udp:*" else ""
            utc_dt = _utc_dt_from_log_ts(ts)
            event = {
                "time": ts,
                "source_vpn": _format_source(source),
                "source_raw": source,
                "destination": dest,
                "ip": ip,
                "sniffed": sniffed,
                "dns": "",
                "route": route,
            }
            if utc_dt:
                event["time_sort"] = utc_dt.timestamp()
            if dest == "udp:*":
                event["traffic_type"] = "UDP"
            if "ERROR" in line:
                event["error"] = True
            events.append(event)
            conn_sources.pop(conn_id, None)
            conn_dests.pop(conn_id, None)
            conn_domains.pop(conn_id, None)

    clash_hosts: dict[str, str] = {}
    clash_sources: dict[str, str] = {}
    clash_traffic: dict[str, dict[str, str]] = {}
    if resolve_dns:
        clash_hosts, clash_sources, clash_traffic = _clash_connections()
    for e in events:
        dest_key = e.get("destination", "")
        if not e.get("source_vpn") and dest_key in clash_sources:
            e["source_raw"] = clash_sources[dest_key]
            e["source_vpn"] = _format_source(clash_sources[dest_key])
        meta = clash_traffic.get(dest_key, {})
        e["traffic_type"] = _infer_traffic_type(
            dest_key,
            e.get("sniffed", ""),
            meta.get("host", ""),
            meta.get("network", ""),
        )
        e["dns"] = _resolve_domain(
            e.get("ip", ""),
            dest_key,
            e.get("sniffed", ""),
            clash_hosts,
            allow_reverse_dns=resolve_dns,
        )

    events = [e for e in events if _routing_event_usable(e)]
    return list(reversed(events)), err


def _decorate_events_metadata(events: list[dict], *, allow_reverse_dns: bool = False) -> None:
    clash_hosts, clash_sources, clash_traffic = _clash_connections()
    for e in events:
        dest_key = e.get("destination", "")
        if not e.get("source_vpn") and dest_key in clash_sources:
            e["source_raw"] = clash_sources[dest_key]
            e["source_vpn"] = _format_source(clash_sources[dest_key])
        meta = clash_traffic.get(dest_key, {})
        if not e.get("traffic_type"):
            e["traffic_type"] = _infer_traffic_type(
                dest_key,
                e.get("sniffed", ""),
                meta.get("host", ""),
                meta.get("network", ""),
            )
        if not e.get("dns"):
            e["dns"] = _resolve_domain(
                e.get("ip", ""),
                dest_key,
                e.get("sniffed", ""),
                clash_hosts,
                allow_reverse_dns=allow_reverse_dns,
            )


def _enrich_client_sources(events: list[dict]) -> None:
    for e in events:
        vpn_ip = e.get("source_vpn") or _format_source(e.get("source_raw", ""))
        e.update(cc.resolve_source(_common.ADMIN_DIR, vpn_ip))


def _parse_csv_filter(value: str | None) -> set[str]:
    if not value:
        return set()
    return {part.strip() for part in value.split(",") if part.strip()}


def _event_client_ip(e: dict) -> str:
    """External (real) client IP for journal column/filter; VPN only as fallback."""
    real = (e.get("source_real") or "").strip()
    if real:
        return real
    return (e.get("source_vpn") or _format_source(e.get("source_raw", ""))).strip()


def _event_matches_filters(
    e: dict,
    *,
    query: str,
    routes: set[str],
    clients: set[str],
    types: set[str],
    source_ip: set[str],
) -> bool:
    if routes and e.get("route") not in routes:
        return False
    if clients:
        name = (e.get("source_name") or "").strip()
        if name not in clients:
            return False
    if types and (e.get("traffic_type") or "") not in types:
        return False
    if source_ip:
        if _event_client_ip(e) not in source_ip:
            return False
    if query:
        hay = (
            f"{e.get('source_name', '')} {e.get('source', '')} {e.get('source_real', '')} "
            f"{e.get('source_vpn', '')} {e.get('source_raw', '')} {e.get('destination', '')} "
            f"{e.get('ip', '')} {e.get('dns', '')} {e.get('sniffed', '')} {e.get('traffic_type', '')}"
        ).lower()
        if query not in hay:
            return False
    return True


