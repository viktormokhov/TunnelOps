"""Routing journal, clash, facets, and query."""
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

from . import _common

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
_routing_day_cache: dict[str, tuple[float, list[dict], str | None]] = {}
ROUTING_CACHE_TTL_LIVE_SEC = 0
ROUTING_CACHE_TTL_STORED_SEC = 30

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
        from app import dockerutil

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


def _routing_cache_key(day: date, *, live_tail: bool) -> str:
    return f"{day.isoformat()}:{'live' if live_tail else 'stored'}"


def _routing_cache_get(day: date, *, live_tail: bool) -> tuple[list[dict], str | None] | None:
    key = _routing_cache_key(day, live_tail=live_tail)
    cached = _routing_day_cache.get(key)
    if not cached:
        return None
    ts, events, err = cached
    ttl = ROUTING_CACHE_TTL_LIVE_SEC if live_tail else ROUTING_CACHE_TTL_STORED_SEC
    if time.time() - ts > ttl:
        _routing_day_cache.pop(key, None)
        return None
    return events, err


def _routing_cache_put(
    day: date,
    events: list[dict],
    err: str | None,
    *,
    live_tail: bool,
) -> None:
    _routing_day_cache[_routing_cache_key(day, live_tail=live_tail)] = (
        time.time(),
        events,
        err,
    )


def invalidate_routing_cache(day: date | None = None) -> None:
    if day is None:
        _routing_day_cache.clear()
        return
    prefix = day.isoformat()
    for key in list(_routing_day_cache):
        if key.startswith(prefix):
            _routing_day_cache.pop(key, None)


def _load_routing_day_events(day: date, *, live: bool = True) -> tuple[list[dict], str | None]:
    today = date.today()
    live_tail = live and day == today
    cached = _routing_cache_get(day, live_tail=live_tail)
    if cached is not None:
        return cached

    err: str | None = None
    events: list[dict]
    tail_lines = min(settings.log_tail_lines, 4000)

    if live_tail:
        clash_events = parse_clash_routing_events()
        raw, err = _docker_logs(
            lines=tail_lines,
            since_minutes=settings.routing_live_since_minutes,
        )
        live_events, parse_err = parse_routing_events(raw=raw, resolve_dns=False)
        if parse_err and not err:
            err = parse_err
        usable_live = [e for e in live_events if _routing_event_usable(e)]
        if usable_live:
            rl.ingest_events(_common.ADMIN_DIR, [dict(e) for e in usable_live])
        stored = rl.read_day_events(_common.ADMIN_DIR, day)
        _localize_event_times(stored)
        _localize_event_times(usable_live)
        events = rl.merge_event_lists(stored, usable_live, clash_events)
    else:
        events = rl.read_day_events(_common.ADMIN_DIR, day)
        if live and not events:
            raw, err = _docker_logs(day=day, lines=tail_lines)
            live_events, parse_err = parse_routing_events(raw=raw, resolve_dns=False)
            if parse_err and not err:
                err = parse_err
            usable_live = [e for e in live_events if _routing_event_usable(e)]
            if usable_live:
                events = rl.merge_day_events(_common.ADMIN_DIR, day, usable_live)
            else:
                events = rl.read_day_events(_common.ADMIN_DIR, day)

    _localize_event_times(events)
    _decorate_events_metadata(events, allow_reverse_dns=False)
    _enrich_client_sources(events)
    if live_tail:
        rl.maintain(_common.ADMIN_DIR)

    _routing_cache_put(day, events, err, live_tail=live_tail)
    return events, err


def _build_routing_facets(events: list[dict], day: date, err: str | None) -> dict:
    clients: dict[str, int] = {}
    routes: dict[str, int] = {}
    types: dict[str, int] = {}
    client_ips: dict[str, int] = {}
    for e in events:
        if not _routing_event_usable(e):
            continue
        name = (e.get("source_name") or "").strip()
        if name:
            clients[name] = clients.get(name, 0) + 1
        route = (e.get("route") or "").strip()
        if route:
            routes[route] = routes.get(route, 0) + 1
        ttype = (e.get("traffic_type") or "").strip()
        if ttype:
            types[ttype] = types.get(ttype, 0) + 1
        cip = _event_client_ip(e)
        if cip:
            client_ips[cip] = client_ips.get(cip, 0) + 1

    routing = rc.read_routing(_common.ADMIN_DIR)
    route_labels = {
        exit_id: spec["label"]
        for exit_id, spec in rc.route_choices(routing).items()
    }
    route_labels.setdefault("direct", "Direct")

    def facet_items(counter: dict[str, int], labels: dict[str, str] | None = None) -> list[dict]:
        return [
            {
                "value": key,
                "label": (labels or {}).get(key, key),
                "count": counter[key],
            }
            for key in sorted(counter, key=lambda k: (-counter[k], k))
        ]

    # source_real is primary; keep source_vpn key as alias for older UI caches
    ip_facets = facet_items(client_ips)
    return {
        "date": day.isoformat(),
        "error": err,
        "facets": {
            "client": facet_items(clients),
            "route": facet_items(routes, route_labels),
            "type": facet_items(types),
            "source_real": ip_facets,
            "source_vpn": ip_facets,
        },
    }


def routing_facets(date_str: str | None = None, *, live: bool = False) -> dict:
    day = _parse_day(date_str) or date.today()
    events, err = _load_routing_day_events(day, live=live)
    return _build_routing_facets(events, day, err)


def query_routing_events(
    date_str: str | None = None,
    route: str | None = None,
    routes: str | None = None,
    clients: str | None = None,
    types: str | None = None,
    source_vpn: str | None = None,
    source_real: str | None = None,
    q: str = "",
    offset: int = 0,
    limit: int = 100,
    *,
    live: bool = True,
    include_facets: bool = False,
) -> dict:
    day = _parse_day(date_str) or date.today()
    limit = min(max(limit, 1), 100)
    offset = max(offset, 0)
    query = q.strip().lower()
    route_filter = _parse_csv_filter(routes)
    if not route_filter and route:
        route_filter = {(route or "").strip().lower()}
    client_filter = _parse_csv_filter(clients)
    type_filter = _parse_csv_filter(types)
    ip_filter = _parse_csv_filter(source_real) or _parse_csv_filter(source_vpn)

    events, err = _load_routing_day_events(day, live=live)
    filtered = [
        e for e in events
        if _routing_event_usable(e)
        and _event_matches_filters(
            e,
            query=query,
            routes=route_filter,
            clients=client_filter,
            types=type_filter,
            source_ip=ip_filter,
        )
    ]

    total = len(filtered)
    page = filtered[offset : offset + limit]

    result = {
        "events": page,
        "total": total,
        "offset": offset,
        "limit": limit,
        "date": day.isoformat(),
        "error": err,
        "hint": None,
    }
    if include_facets:
        result["facets"] = _build_routing_facets(events, day, err)["facets"]
    return result

