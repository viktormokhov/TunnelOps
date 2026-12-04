"""Routing journal query, facets, cache."""

import time
from datetime import date

from app.config.settings import settings
from app.routing import routing_config as rc
from app.routing import routing_log as rl

from app.services import _common
from app.services.routing_events_parse import (
    _decorate_events_metadata,
    _docker_logs,
    _enrich_client_sources,
    _event_client_ip,
    _event_matches_filters,
    _localize_event_times,
    _parse_csv_filter,
    _parse_day,
    _routing_event_usable,
    lookup_dns,
    parse_clash_routing_events,
    parse_routing_events,
)

_routing_day_cache: dict[str, tuple[float, list[dict], str | None]] = {}
ROUTING_CACHE_TTL_LIVE_SEC = 0
ROUTING_CACHE_TTL_STORED_SEC = 30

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

