"""Geo list helpers and domain probes."""
import re
import urllib.request

from . import _common
from ._common import read_lines, write_lines

def geo_line_for_ui(line: str) -> str:
    s = line.strip().lower()
    if s.startswith("||") and not s.endswith("^"):
        return f".{s[2:]}"
    return s


def normalize_geo_domain(item: str) -> str:
    """AdGuard: ||zone.tld = apex + все поддомены; ||zone.tld^ = только apex."""
    s = item.strip().lower()
    if not s or s.startswith("#"):
        return ""
    if s.startswith("||"):
        return s
    if s.startswith("*."):
        return f"||{s[2:].lstrip('.')}"
    if s.startswith("."):
        return f"||{s.lstrip('.')}"
    return f"||{s.lstrip('.')}"

def geo_has_domain(domain: str) -> bool:
    host = (domain or "").strip().lower().lstrip(".")
    if not host:
        return False
    for item in read_lines(_common.GEO_FILE):
        zone = item.lower()
        if zone.startswith("||"):
            zone = zone[2:]
        zone = zone.rstrip("^").lstrip(".")
        if not zone:
            continue
        if host == zone or host.endswith("." + zone):
            return True
    return False

def add_geo_domain(domain: str, *, apply: bool = True) -> dict:
    host = (domain or "").strip().lower().lstrip(".")
    if host.startswith("*."):
        host = host[2:]
    if not host or "." not in host:
        return {"ok": False, "error": "bad_domain"}
    if geo_has_domain(host):
        return {"ok": True, "already": True, "domain": host, "count": len(read_lines(_common.GEO_FILE))}
    write_lines(_common.GEO_FILE, read_lines(_common.GEO_FILE) + [host], _common.GEO_HEADER)
    out = {"ok": True, "already": False, "domain": host, "count": len(read_lines(_common.GEO_FILE))}
    if apply:
        from .apply import apply_changes

        # Без probe exit: добавление домена не меняет health, а handshake/TCP — дорого.
        out["apply"] = apply_changes(probe_health=False)
    return out

def probe_domain_direct(domain: str, timeout: float = 1.5) -> dict:
    import urllib.request
    host = (domain or "").strip().lower().lstrip(".")
    if host.startswith("*."):
        host = host[2:]
    if not host or "." not in host or not re.fullmatch(r"[a-z0-9.-]+", host):
        return {"ok": False, "error": "bad_domain", "domain": host}
    if host.endswith((".ru", ".su", ".xn--p1ai")):
        return {"ok": True, "domain": host, "in_geo": geo_has_domain(host), "reachable": True, "offer_add": False, "skipped": "ru"}
    if geo_has_domain(host):
        return {"ok": True, "domain": host, "in_geo": True, "reachable": None, "offer_add": False}
    reachable = False
    error = None
    try:
        req = urllib.request.Request("https://%s/" % host, method="GET", headers={"User-Agent": "tunnel-ops-probe/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            reachable = 200 <= int(getattr(resp, "status", 200) or 200) < 500
    except Exception as exc:
        error = exc.__class__.__name__
        reachable = False
    return {"ok": True, "domain": host, "in_geo": False, "reachable": reachable, "offer_add": (not reachable), "error": error}

