"""Cached IP → ISP / country / coords (ipinfo.io)."""

import ipaddress
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

CACHE_FILE = "dest-geo-cache-v3.json"
CHUNK_SIZE = 40
REQUEST_GAP_SEC = 0.12
LOOKUP_URL = "https://ipinfo.io/{ip}/json"
RETRY_EMPTY_AFTER_SEC = 6 * 3600
_UA = "tunnel-ops/1.0"

_last_request_at = 0.0


def cache_path(admin_dir: Path) -> Path:
    return admin_dir / CACHE_FILE


def _load_cache(admin_dir: Path) -> dict[str, Any]:
    path = cache_path(admin_dir)
    if not path.exists():
        return {"ips": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"ips": {}}
    if not isinstance(data, dict):
        return {"ips": {}}
    data.setdefault("ips", {})
    return data


def _save_cache(admin_dir: Path, data: dict[str, Any]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    data["updated_at"] = time.time()
    cache_path(admin_dir).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def country_flag(country_code: str) -> str:
    code = (country_code or "").strip().upper()
    if len(code) != 2 or not code.isalpha():
        return ""
    return "".join(chr(0x1F1E6 + ord(ch) - ord("A")) for ch in code)


def country_flag_url(country_code: str) -> str:
    code = (country_code or "").strip().lower()
    if len(code) != 2 or not code.isalpha():
        return ""
    return f"https://flagcdn.com/w20/{code}.png"


def is_public_ip(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip.strip())
    except ValueError:
        return False
    return not (
        addr.is_private
        or addr.is_loopback
        or addr.is_reserved
        or addr.is_link_local
        or addr.is_multicast
    )


def _throttle() -> None:
    global _last_request_at
    wait = REQUEST_GAP_SEC - (time.time() - _last_request_at)
    if wait > 0:
        time.sleep(wait)


def _fetch_one(ip: str) -> dict[str, Any] | None:
    """Один IP через ipinfo.io; None при ошибке."""
    global _last_request_at
    _throttle()
    req = urllib.request.Request(
        LOOKUP_URL.format(ip=ip),
        headers={"User-Agent": _UA, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            row = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None
    finally:
        _last_request_at = time.time()

    if not isinstance(row, dict) or row.get("bogon") or row.get("error"):
        return None
    city = str(row.get("city") or "").strip()
    region = str(row.get("region") or "").strip()
    code = str(row.get("country") or "").strip()
    org = str(row.get("org") or "").strip()
    if org.upper().startswith("AS") and " " in org:
        org = org.split(" ", 1)[1].strip() or org
    info: dict[str, Any] = {
        "isp": org or "—",
        "country": city or region or code or "—",
        "country_code": code,
        "city": city,
    }
    loc = str(row.get("loc") or "").strip()
    try:
        lat_s, lon_s = loc.split(",", 1)
        info["lat"] = float(lat_s)
        info["lon"] = float(lon_s)
    except (ValueError, TypeError):
        return None
    return info


def _fetch_chunk(ips: list[str]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for ip in ips:
        info = _fetch_one(ip)
        if info:
            out[ip] = info
    return out


def _cache_has_coords(cached: dict[str, Any] | None) -> bool:
    if not cached:
        return False
    try:
        float(cached.get("lat"))
        float(cached.get("lon"))
    except (TypeError, ValueError):
        return False
    return True


def enrich_ips(admin_dir: Path, ips: list[str]) -> dict[str, dict[str, Any]]:
    """Return geo map for IPs; fills cache for unknown public IPs."""
    cache = _load_cache(admin_dir)
    stored: dict[str, dict[str, Any]] = cache.get("ips") or {}
    result: dict[str, dict[str, Any]] = {}
    missing: list[str] = []

    now = time.time()
    for raw in ips:
        ip = raw.strip()
        if not ip or not is_public_ip(ip):
            continue
        cached = stored.get(ip)
        if (
            cached
            and str(cached.get("country_code") or "").strip()
            and _cache_has_coords(cached)
        ):
            result[ip] = cached
            continue
        checked_at = float((cached or {}).get("checked_at") or 0)
        if (
            cached
            and (now - checked_at) < RETRY_EMPTY_AFTER_SEC
            and _cache_has_coords(cached)
        ):
            result[ip] = cached
            continue
        if ip not in missing:
            missing.append(ip)

    for offset in range(0, len(missing), CHUNK_SIZE):
        chunk = missing[offset : offset + CHUNK_SIZE]
        fetched = _fetch_chunk(chunk)
        for ip in chunk:
            info = fetched.get(ip) or {
                "isp": "—",
                "country": "—",
                "country_code": "",
                "city": "",
            }
            info["checked_at"] = now
            stored[ip] = info
            result[ip] = info

    if missing:
        cache["ips"] = stored
        _save_cache(admin_dir, cache)
    return result
