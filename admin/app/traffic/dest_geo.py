"""Cached IP → ISP / country lookup (ip-api.com, batch)."""

import http.client
import ipaddress
import json
import socket
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

CACHE_FILE = "dest-geo-cache.json"
BATCH_SIZE = 80
BATCH_MIN_INTERVAL_SEC = 0.4
LOOKUP_FIELDS = "status,message,query,isp,org,country,countryCode"
RETRY_EMPTY_AFTER_SEC = 6 * 3600
_SO_BINDTODEVICE = 25
_EXIT_IFACE = b"awg-exit\0"

_last_batch_at = 0.0


class _ExitHTTPConnection(http.client.HTTPConnection):
    def connect(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if self.timeout is not None:
            sock.settimeout(self.timeout)
        try:
            sock.setsockopt(socket.SOL_SOCKET, _SO_BINDTODEVICE, _EXIT_IFACE)
        except OSError:
            pass
        sock.connect((self.host, self.port if self.port is not None else 80))
        self.sock = sock


class _ExitHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_ExitHTTPConnection, req)


def _urlopen(req: urllib.request.Request, timeout: int):
    return urllib.request.build_opener(_ExitHTTPHandler()).open(req, timeout=timeout)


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


def _fetch_batch(ips: list[str]) -> dict[str, dict[str, str]]:
    global _last_batch_at
    if not ips:
        return {}
    now = time.time()
    wait = BATCH_MIN_INTERVAL_SEC - (now - _last_batch_at)
    if wait > 0:
        time.sleep(wait)
    payload = json.dumps([{"query": ip, "fields": LOOKUP_FIELDS} for ip in ips]).encode("utf-8")
    req = urllib.request.Request(
        "http://ip-api.com/batch",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    out: dict[str, dict[str, str]] = {}
    try:
        with _urlopen(req, 8) as resp:
            rows = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return out
    finally:
        _last_batch_at = time.time()

    if not isinstance(rows, list):
        return out
    for row in rows:
        if not isinstance(row, dict) or row.get("status") != "success":
            continue
        ip = str(row.get("query", "")).strip()
        if not ip:
            continue
        isp = str(row.get("isp") or row.get("org") or "").strip()
        country = str(row.get("country") or "").strip()
        out[ip] = {
            "isp": isp or "—",
            "country": country or "—",
            "country_code": str(row.get("countryCode") or "").strip(),
        }
    return out


def enrich_ips(admin_dir: Path, ips: list[str]) -> dict[str, dict[str, str]]:
    """Return geo map for IPs; fills cache for unknown public IPs."""
    cache = _load_cache(admin_dir)
    stored: dict[str, dict[str, str]] = cache.get("ips") or {}
    result: dict[str, dict[str, str]] = {}
    missing: list[str] = []

    now = time.time()
    for raw in ips:
        ip = raw.strip()
        if not ip or not is_public_ip(ip):
            continue
        cached = stored.get(ip)
        if cached and str(cached.get("country_code") or "").strip():
            result[ip] = cached
            continue
        checked_at = float((cached or {}).get("checked_at") or 0)
        if cached and (now - checked_at) < RETRY_EMPTY_AFTER_SEC:
            result[ip] = cached
            continue
        if ip not in missing:
            missing.append(ip)

    for offset in range(0, len(missing), BATCH_SIZE):
        chunk = missing[offset : offset + BATCH_SIZE]
        fetched = _fetch_batch(chunk)
        for ip in chunk:
            info = fetched.get(ip) or {"isp": "—", "country": "—", "country_code": ""}
            info["checked_at"] = now
            stored[ip] = info
            result[ip] = info

    if missing:
        cache["ips"] = stored
        _save_cache(admin_dir, cache)
    return result