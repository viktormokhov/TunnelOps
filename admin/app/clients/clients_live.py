"""Live WG/Amnezia maps (vpn↔real IP, handshake, clientsTable)."""

import json
import re
import subprocess
import time
from pathlib import Path
from typing import Any

from app.config.settings import settings

IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")

_wg_cache_at = 0.0
_wg_vpn_real: dict[str, str] = {}
_wg_peer_vpn: dict[str, str] = {}
_wg_handshake_at = 0.0
_wg_handshake: dict[str, dict[str, Any]] = {}
_amnezia_cache_at = 0.0
_amnezia_cache: list[dict[str, str]] = []
CACHE_TTL_SEC = 15




def _docker_cat(remote_path: str) -> str:
    from app.infra import dockerutil

    cmd = ["docker", "exec", settings.amnezia_container, "cat", remote_path]
    try:
        r = dockerutil.run(cmd, timeout=10)
        if r.returncode != 0:
            return ""
        return r.stdout or ""
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return ""


def _vpn_from_allowed(allowed: str) -> str:
    # Prefer host /32 peers; skip broader LAN-style routes.
    for cidr in (allowed or "").split(","):
        raw = cidr.strip()
        if not raw:
            continue
        if "/" in raw:
            ip, prefix = raw.split("/", 1)
            if prefix.strip() != "32":
                continue
        else:
            ip = raw
        ip = ip.strip()
        if IP_RE.match(ip):
            return ip
    return ""


def _host_vpn_ips(allowed: str) -> list[str]:
    ips: list[str] = []
    for cidr in (allowed or "").split(","):
        raw = cidr.strip()
        if not raw:
            continue
        if "/" in raw:
            ip, prefix = raw.split("/", 1)
            if prefix.strip() != "32":
                continue
        else:
            ip = raw
        ip = ip.strip()
        if IP_RE.match(ip):
            ips.append(ip)
    return ips


def _endpoint_ip(endpoint: str) -> str:
    endpoint = (endpoint or "").strip()
    if not endpoint or endpoint == "(none)":
        return ""
    host = endpoint.rsplit(":", 1)[0]
    if host.startswith("["):
        host = host[1:-1]
    return host if IP_RE.match(host) else ""


def _parse_wg_dump(stdout: str, vpn_real: dict[str, str], peer_vpn: dict[str, str]) -> None:
    for line in (stdout or "").splitlines():
        parts = line.split("\t")
        if len(parts) < 8:
            continue
        peer_id = parts[0].strip()
        endpoint = _endpoint_ip(parts[2])
        for vpn_ip in _host_vpn_ips(parts[3]):
            peer_vpn[peer_id] = vpn_ip
            if endpoint:
                vpn_real[vpn_ip] = endpoint


WG_PLAIN_DUMP_NAME = "wg-plain.dump"


def wg_plain_dump_path() -> Path:
    return Path(settings.sing_box_dir) / "admin" / WG_PLAIN_DUMP_NAME


def _merge_wg_plain_dump_file(
    vpn_real: dict[str, str],
    peer_vpn: dict[str, str],
    handshake: dict[str, dict[str, Any]] | None = None,
    *,
    now: float | None = None,
) -> None:
    """Merge host-written wg-plain dump (avoids nested docker hang from admin)."""
    path = wg_plain_dump_path()
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return
    _parse_wg_dump(text, vpn_real, peer_vpn)
    if handshake is None:
        return
    ts = time.time() if now is None else now
    lines = [line for line in text.splitlines() if line.strip()]
    for line in lines[1:]:
        parts = line.split("\t")
        if len(parts) < 5:
            continue
        try:
            hs_unix = int(parts[4] or 0)
        except ValueError:
            hs_unix = 0
        age = max(0, int(ts) - hs_unix) if hs_unix > 0 else None
        for vpn_ip in _host_vpn_ips(parts[3]):
            handshake[vpn_ip] = {
                "handshake_age_sec": age,
                "latest_handshake_unix": hs_unix if hs_unix > 0 else None,
            }


def _load_wg_maps() -> tuple[dict[str, str], dict[str, str]]:
    global _wg_cache_at, _wg_vpn_real, _wg_peer_vpn
    now = time.time()
    if now - _wg_cache_at < CACHE_TTL_SEC and _wg_vpn_real:
        return _wg_vpn_real, _wg_peer_vpn

    vpn_real: dict[str, str] = {}
    peer_vpn: dict[str, str] = {}
    from app.infra import dockerutil

    cmd = ["docker", "exec", settings.amnezia_container, "wg", "show", "awg0", "dump"]
    try:
        r = dockerutil.run(cmd, timeout=10)
        if r.returncode == 0:
            _parse_wg_dump(r.stdout or "", vpn_real, peer_vpn)
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        pass

    _merge_wg_plain_dump_file(vpn_real, peer_vpn)

    _wg_vpn_real = vpn_real
    _wg_peer_vpn = peer_vpn
    _wg_cache_at = now
    return vpn_real, peer_vpn


def wg_vpn_real_map() -> dict[str, str]:
    vpn_real, _ = _load_wg_maps()
    return vpn_real


def wg_client_handshake_map() -> dict[str, dict[str, Any]]:
    """vpn_ip -> handshake_age_sec, latest_handshake_unix."""
    global _wg_handshake_at, _wg_handshake
    now = time.time()
    if now - _wg_handshake_at < CACHE_TTL_SEC and _wg_handshake:
        return _wg_handshake

    result: dict[str, dict[str, Any]] = {}
    from app.infra import dockerutil

    cmd = ["docker", "exec", settings.amnezia_container, "wg", "show", "awg0", "dump"]
    try:
        r = dockerutil.run(cmd, timeout=10)
        if r.returncode != 0:
            _merge_wg_plain_dump_file({}, {}, result, now=now)
            _wg_handshake = result
            _wg_handshake_at = now
            return result
        lines = [line for line in (r.stdout or "").splitlines() if line.strip()]
        for line in lines[1:]:
            parts = line.split("\t")
            if len(parts) < 5:
                continue
            try:
                hs_unix = int(parts[4] or 0)
            except ValueError:
                hs_unix = 0
            age = max(0, int(now) - hs_unix) if hs_unix > 0 else None
            for vpn_ip in _host_vpn_ips(parts[3]):
                result[vpn_ip] = {
                    "handshake_age_sec": age,
                    "latest_handshake_unix": hs_unix if hs_unix > 0 else None,
                }
    except (OSError, subprocess.TimeoutExpired):
        pass

    _merge_wg_plain_dump_file({}, {}, result, now=now)

    _wg_handshake = result
    _wg_handshake_at = now
    return result


def amnezia_clients() -> list[dict[str, str]]:
    global _amnezia_cache_at, _amnezia_cache
    now = time.time()
    if now - _amnezia_cache_at < CACHE_TTL_SEC and _amnezia_cache:
        return _amnezia_cache

    _, peer_vpn = _load_wg_maps()
    raw = _docker_cat(settings.amnezia_clients_table)
    rows: list[dict[str, str]] = []
    if raw.strip():
        try:
            table = json.loads(raw)
        except json.JSONDecodeError:
            table = []
        if isinstance(table, list):
            for item in table:
                if not isinstance(item, dict):
                    continue
                client_id = str(item.get("clientId", "")).strip()
                user = item.get("userData") or {}
                if not isinstance(user, dict):
                    user = {}
                name = str(user.get("clientName", "")).strip()
                vpn_ip = _vpn_from_allowed(str(user.get("allowedIps", "")))
                if not vpn_ip and client_id:
                    vpn_ip = peer_vpn.get(client_id, "")
                if not client_id and not name:
                    continue
                rows.append(
                    {
                        "client_id": client_id,
                        "amnezia_name": name,
                        "vpn_ip": vpn_ip,
                    }
                )

    _amnezia_cache = rows
    _amnezia_cache_at = now
    return rows


