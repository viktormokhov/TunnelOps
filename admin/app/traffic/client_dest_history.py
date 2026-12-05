"""Per-client unique external source IP history with ISP/country."""

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.clients import clients_config as cc
from app.traffic import dest_geo as dg

HISTORY_FILE = "client-source-history.json"


def history_path(admin_dir: Path) -> Path:
    return admin_dir / HISTORY_FILE


def _load_history(admin_dir: Path) -> dict[str, Any]:
    path = history_path(admin_dir)
    if not path.exists():
        return {"clients": {}}
    try:
        import json

        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {"clients": {}}
    if not isinstance(data, dict):
        return {"clients": {}}
    data.setdefault("clients", {})
    return data


def _save_history(admin_dir: Path, data: dict[str, Any]) -> None:
    import json

    admin_dir.mkdir(parents=True, exist_ok=True)
    history_path(admin_dir).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def ingest_current_sources(admin_dir: Path) -> None:
    """Snapshot WireGuard / VLESS endpoint IPs into persistent per-client history."""
    now = datetime.now(timezone.utc)
    now_iso = now.astimezone().strftime("%Y-%m-%d %H:%M")
    wg_map = cc.wg_vpn_real_map()
    data = _load_history(admin_dir)
    clients = data.setdefault("clients", {})

    pairs: list[tuple[str, str]] = [(k, v) for k, v in wg_map.items()]
    try:
        from app.clients import vless_clients as vc

        for row in vc.list_client_rows(admin_dir):
            vip = str(row.get("vpn_ip") or "").strip()
            rip = str(row.get("real_ip") or "").strip()
            if vip and rip:
                pairs.append((vip, rip))
    except Exception:
        pass

    for vpn_ip, real_ip in pairs:
        vpn_ip = (vpn_ip or "").strip()
        real_ip = (real_ip or "").strip()
        if not vpn_ip or not real_ip or not dg.is_public_ip(real_ip):
            continue
        bucket = clients.setdefault(vpn_ip, {})
        row = bucket.get(real_ip)
        if not row:
            bucket[real_ip] = {
                "first_seen": now_iso,
                "last_seen": now_iso,
                "hits": 1,
            }
        else:
            row["last_seen"] = now_iso
            row["hits"] = int(row.get("hits", 0)) + 1

    _save_history(admin_dir, data)


def client_dest_history(
    admin_dir: Path,
    *,
    vpn_ip: str | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    limit = min(max(limit, 1), 300)
    vpn_filter = (vpn_ip or "").strip() or None

    ingest_current_sources(admin_dir)
    data = _load_history(admin_dir)
    buckets: dict[str, dict[str, dict[str, Any]]] = data.get("clients") or {}

    name_map = {
        row["vpn_ip"]: row.get("display_name") or row.get("amnezia_name") or row["vpn_ip"]
        for row in cc.list_merged_clients(admin_dir)
        if row.get("vpn_ip")
    }

    all_geo_ips: list[str] = []
    for src, client_rows in buckets.items():
        if vpn_filter and src != vpn_filter:
            continue
        for ip in client_rows:
            if dg.is_public_ip(ip):
                all_geo_ips.append(ip)
    geo_map = dg.enrich_ips(admin_dir, list(dict.fromkeys(all_geo_ips)))

    clients_out: list[dict[str, Any]] = []
    for src in sorted(buckets, key=lambda ip: (name_map.get(ip, ip).lower(), ip)):
        if vpn_filter and src != vpn_filter:
            continue
        rows = [
            {"address": ip, **meta}
            for ip, meta in buckets[src].items()
        ]
        rows.sort(
            key=lambda r: (r.get("last_seen", ""), -int(r.get("hits", 0)), r["address"]),
            reverse=True,
        )
        items: list[dict[str, Any]] = []
        for row in rows[:limit]:
            ip = row["address"]
            geo = geo_map.get(ip, {"isp": "—", "country": "—", "country_code": ""})
            isp = geo.get("isp") or "—"
            country = geo.get("country") or "—"
            code = str(geo.get("country_code") or "").strip()
            flag = dg.country_flag(code)
            country_label = f"{flag} {country}".strip() if flag else country
            item: dict[str, Any] = {
                "address": ip,
                "provider": isp,
                "country": country,
                "country_code": code.lower() if code else "",
                "country_flag": flag,
                "country_flag_url": dg.country_flag_url(code),
                "label": f"{ip} - {isp} - {country_label}",
                "hits": int(row.get("hits", 0)),
                "first_seen": row.get("first_seen", ""),
                "last_seen": row.get("last_seen", ""),
            }
            try:
                item["lat"] = float(geo["lat"])
                item["lon"] = float(geo["lon"])
            except (KeyError, TypeError, ValueError):
                pass
            items.append(item)
        clients_out.append({
            "vpn_ip": src,
            "name": name_map.get(src, src),
            "addresses": items,
        })

    total_addresses = sum(len(v) for v in buckets.values())
    return {
        "period": "all",
        "total_addresses": total_addresses,
        "limit": limit,
        "clients": clients_out,
    }


def clear_client_history(admin_dir: Path, vpn_ip: str) -> dict[str, int]:
    """Drop saved external source IPs for one VPN client."""
    vpn_ip = (vpn_ip or "").strip()
    data = _load_history(admin_dir)
    clients: dict[str, Any] = data.get("clients") or {}
    removed = len(clients.pop(vpn_ip, {}) or {})
    _save_history(admin_dir, data)
    return {"addresses_removed": removed}