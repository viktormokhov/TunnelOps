"""Per-client per-site traffic volume (bytes) via sing-box clash API."""

import json
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from app.clients import clients_config as cc
from app.config.settings import settings

STORE_FILE = "site-traffic-stats.json"


def _routing_tz() -> ZoneInfo:
    try:
        return ZoneInfo(settings.routing_timezone)
    except Exception:
        return ZoneInfo("UTC")


def _local_today() -> date:
    return datetime.now(_routing_tz()).date()
PERIODS: dict[str, int] = {"day": 1, "week": 7, "month": 30}
INGEST_MIN_INTERVAL_SEC = 20

_last_ingest_at = 0.0


def store_path(admin_dir: Path) -> Path:
    return admin_dir / STORE_FILE


def _load_store(admin_dir: Path) -> dict[str, Any]:
    path = store_path(admin_dir)
    if not path.exists():
        return {"conn_state": {}, "daily": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"conn_state": {}, "daily": {}}
    if not isinstance(data, dict):
        return {"conn_state": {}, "daily": {}}
    data.setdefault("conn_state", {})
    data.setdefault("daily", {})
    return data


def _save_store(admin_dir: Path, data: dict[str, Any]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    data["updated_at"] = datetime.now(timezone.utc).isoformat()
    store_path(admin_dir).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def _site_label(meta: dict[str, Any]) -> str:
    host = str(meta.get("host") or "").strip().rstrip(".").lower()
    if host and not host.replace(".", "").isdigit():
        return host
    ip = str(meta.get("destinationIP") or meta.get("destinationIp") or "").strip()
    port = meta.get("destinationPort") or ""
    if ip and port:
        return f"{ip}:{port}"
    return ip or ""


def _fetch_connections() -> list[dict[str, Any]]:
    url = f"{settings.clash_api_url.rstrip('/')}/connections"
    req = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {settings.clash_api_secret}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, UnicodeEncodeError):
        return []
    conns = data.get("connections", [])
    return conns if isinstance(conns, list) else []


def ingest_site_traffic(admin_dir: Path, *, force: bool = False) -> int:
    """Sample clash connections and accumulate byte deltas per client/site."""
    global _last_ingest_at
    now = time.time()
    if not force and now - _last_ingest_at < INGEST_MIN_INTERVAL_SEC:
        return 0
    _last_ingest_at = now

    store = _load_store(admin_dir)
    conn_state: dict[str, dict[str, Any]] = store.get("conn_state") or {}
    daily: dict[str, dict[str, dict[str, int]]] = store.get("daily") or {}
    day_key = _local_today().isoformat()
    day_bucket = daily.setdefault(day_key, {})

    seen_ids: set[str] = set()
    added = 0

    for conn in _fetch_connections():
        conn_id = str(conn.get("id", "")).strip()
        if not conn_id:
            continue
        meta = conn.get("metadata") or {}
        src_ip = str(meta.get("sourceIP") or meta.get("sourceIp") or "").strip()
        user = str(meta.get("user") or "").strip()
        inbound = str(meta.get("inbound") or meta.get("inboundName") or "").strip()
        # VLESS: bucket by auth_user (client id). Amnezia/WG: by source VPN IP.
        if user and (inbound == "vless-in" or user.startswith("c_")):
            src = user
        else:
            src = src_ip
        site = _site_label(meta)
        if not src or not site:
            continue
        upload = int(conn.get("upload") or 0)
        download = int(conn.get("download") or 0)
        total = max(0, upload) + max(0, download)
        seen_ids.add(conn_id)

        prev = conn_state.get(conn_id)
        delta = total
        if prev:
            prev_total = int(prev.get("upload", 0)) + int(prev.get("download", 0))
            if total >= prev_total:
                delta = total - prev_total
            else:
                delta = 0

        if delta > 0:
            client_bucket = day_bucket.setdefault(src, {})
            client_bucket[site] = int(client_bucket.get(site, 0)) + delta
            added += delta

        conn_state[conn_id] = {
            "upload": upload,
            "download": download,
            "src": src,
            "site": site,
            "ts": now,
        }

    stale_cutoff = now - 600
    for conn_id in list(conn_state):
        if conn_id not in seen_ids and float(conn_state[conn_id].get("ts", 0)) < stale_cutoff:
            conn_state.pop(conn_id, None)

    cutoff_day = _local_today() - timedelta(days=PERIODS["month"] + 1)
    for key in list(daily):
        try:
            if date.fromisoformat(key) < cutoff_day:
                daily.pop(key, None)
        except ValueError:
            daily.pop(key, None)

    store["conn_state"] = conn_state
    store["daily"] = daily
    _save_store(admin_dir, store)
    return added


def _sum_period_bytes(
    daily: dict[str, dict[str, dict[str, int]]],
    *,
    days: int,
    vpn_ip: str | None,
) -> dict[str, dict[str, int]]:
    totals: dict[str, dict[str, int]] = {}
    today = _local_today()
    for offset in range(days):
        day = (today - timedelta(days=offset)).isoformat()
        bucket = daily.get(day) or {}
        for src, sites in bucket.items():
            if vpn_ip and src != vpn_ip:
                continue
            totals.setdefault(src, {})
            for site, nbytes in sites.items():
                totals[src][site] = totals[src].get(site, 0) + int(nbytes)
    return totals


def client_site_stats(
    admin_dir: Path,
    *,
    period: str = "day",
    vpn_ip: str | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    period = period if period in PERIODS else "day"
    limit = min(max(limit, 1), 50)
    ingest_site_traffic(admin_dir, force=True)

    store = _load_store(admin_dir)
    daily = store.get("daily") or {}
    totals = _sum_period_bytes(daily, days=PERIODS[period], vpn_ip=vpn_ip)

    name_map: dict[str, str] = {}
    for row in cc.list_merged_clients(admin_dir):
        label = row.get("display_name") or row.get("amnezia_name") or row.get("vpn_ip") or row.get("client_id") or ""
        if row.get("vpn_ip"):
            name_map[row["vpn_ip"]] = label
        if row.get("tunnel_type") == "vless" and row.get("client_id"):
            name_map[row["client_id"]] = label

    clients_out: list[dict[str, Any]] = []
    for src in sorted(totals, key=lambda ip: (name_map.get(ip, ip).lower(), ip)):
        ranked = sorted(totals[src].items(), key=lambda item: (-item[1], item[0]))[:limit]
        clients_out.append({
            "vpn_ip": src,
            "name": name_map.get(src, src),
            "sites": [
                {"site": site, "bytes": nbytes}
                for site, nbytes in ranked
            ],
        })

    return {
        "period": period,
        "days": PERIODS[period],
        "limit": limit,
        "metric": "bytes",
        "updated_at": store.get("updated_at"),
        "clients": clients_out,
    }


def invalidate_site_traffic_cache() -> None:
    global _last_ingest_at
    _last_ingest_at = 0.0


def clear_client_site_stats(admin_dir: Path, vpn_ip: str) -> dict[str, int]:
    """Remove per-site byte counters and live conn state for one VPN client."""
    vpn_ip = (vpn_ip or "").strip()
    store = _load_store(admin_dir)
    daily: dict[str, dict[str, dict[str, int]]] = store.get("daily") or {}
    sites_removed = 0
    days_touched = 0

    for day_key, bucket in daily.items():
        client_bucket = bucket.pop(vpn_ip, None)
        if client_bucket:
            days_touched += 1
            sites_removed += len(client_bucket)

    conn_state: dict[str, dict[str, Any]] = store.get("conn_state") or {}
    conns_removed = 0
    for conn_id in list(conn_state):
        if str(conn_state[conn_id].get("src", "")).strip() == vpn_ip:
            conn_state.pop(conn_id, None)
            conns_removed += 1

    store["daily"] = daily
    store["conn_state"] = conn_state
    _save_store(admin_dir, store)
    invalidate_site_traffic_cache()
    return {
        "sites_removed": sites_removed,
        "days_touched": days_touched,
        "connections_removed": conns_removed,
    }