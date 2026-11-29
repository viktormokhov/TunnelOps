"""DDNS helpers for custom exit nodes (DuckDNS + enter-node endpoint refresh)."""


import ipaddress
import logging
import re
import shlex
import socket
import threading
from pathlib import Path
from typing import Any, Callable

from app.exits import exit_tunnel as et
from app.routing import routing_config as rc

LogFn = Callable[[str], None]
log = logging.getLogger("exit_ddns")

_HOSTNAME_RE = re.compile(r"^(?=.{1,253}$)(?!-)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
_stop = threading.Event()
_thread: threading.Thread | None = None
WATCH_INTERVAL_SEC = 60


def is_ip(value: str) -> bool:
    try:
        ipaddress.ip_address(value.strip("[]"))
        return True
    except ValueError:
        return False


def parse_endpoint(endpoint: str) -> tuple[str, int] | None:
    endpoint = (endpoint or "").strip()
    if not endpoint:
        return None
    if endpoint.startswith("["):
        end = endpoint.find("]")
        if end < 0 or end + 1 >= len(endpoint) or endpoint[end + 1] != ":":
            return None
        host = endpoint[1:end]
        port_s = endpoint[end + 2 :]
    else:
        if endpoint.count(":") != 1:
            return None
        host, port_s = endpoint.rsplit(":", 1)
    try:
        port = int(port_s)
    except ValueError:
        return None
    if not 1 <= port <= 65535 or not host:
        return None
    return host, port


def normalize_ddns_hostname(raw: str) -> str:
    host = str(raw or "").strip().lower().rstrip(".")
    if not host or is_ip(host) or not _HOSTNAME_RE.match(host):
        raise ValueError("ddns_hostname must be a DNS name (not an IP)")
    return host


def duckdns_subdomain(hostname: str) -> str:
    host = normalize_ddns_hostname(hostname)
    if not host.endswith(".duckdns.org"):
        raise ValueError("DuckDNS hostname must end with .duckdns.org")
    sub = host[: -len(".duckdns.org")]
    if not sub or "." in sub:
        raise ValueError("DuckDNS subdomain invalid")
    return sub


def resolve_ipv4(host: str) -> str | None:
    try:
        infos = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_DGRAM)
    except socket.gaierror:
        return None
    for info in infos:
        addr = info[4][0]
        if addr:
            return addr
    return None


def set_peer_endpoint(interface: str, peer_public_key: str, endpoint: str) -> None:
    r = et._docker_exec(
        ["awg", "set", interface, "peer", peer_public_key, "endpoint", endpoint],
        timeout=20,
    )
    if r.returncode != 0:
        r = et._docker_exec(
            ["wg", "set", interface, "peer", peer_public_key, "endpoint", endpoint],
            timeout=20,
        )
    if r.returncode != 0:
        raise RuntimeError(f"set endpoint failed: {(r.stderr or r.stdout)[:200]}")


def current_peer_endpoint(interface: str) -> str:
    status = et.tunnel_status(interface)
    return str(status.get("endpoint") or "").strip()


def remote_setup_duckdns(client, *, hostname: str, token: str, log: LogFn) -> None:
    import base64

    from . import exit_ssh

    sub = duckdns_subdomain(hostname)
    tok = str(token or "").strip()
    if not tok:
        raise ValueError("ddns_token required for DuckDNS auto-setup")
    body = (
        "#!/bin/sh\n"
        f'curl -fsS "https://www.duckdns.org/update?domains={sub}&token={tok}&ip=" '
        ">/var/log/tunnelops-duckdns.log 2>&1 || true\n"
    )
    b64 = base64.b64encode(body.encode()).decode()
    script = f"""set -e
install -d /opt/tunnelops
echo {shlex.quote(b64)} | base64 -d > /opt/tunnelops/duckdns.sh
chmod 700 /opt/tunnelops/duckdns.sh
/opt/tunnelops/duckdns.sh || true
(crontab -l 2>/dev/null | grep -v tunnelops/duckdns.sh || true; echo '*/5 * * * * /opt/tunnelops/duckdns.sh') | crontab -
echo duckdns_ok
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=60)
    log(f"DDNS: DuckDNS updater installed for {hostname}")


def refresh_exit_endpoint(row: dict[str, Any]) -> str | None:
    """Re-resolve DDNS hostname and live-update awg peer endpoint. Returns note or None."""
    tunnel = row.get("tunnel") or {}
    if not tunnel.get("ddns"):
        return None
    parsed = parse_endpoint(str(tunnel.get("endpoint") or ""))
    if not parsed:
        return None
    host, port = parsed
    if is_ip(host):
        return None
    ip = resolve_ipv4(host)
    if not ip:
        return f"{row.get('id')}: resolve failed for {host}"
    iface = str(row.get("interface") or "")
    peer = str(tunnel.get("peer_public_key") or "")
    if not iface or not peer:
        return None
    desired = f"{ip}:{port}"
    current = current_peer_endpoint(iface)
    # wg show endpoint may be host:port or ip:port
    cur_host = current.rsplit(":", 1)[0].strip("[]") if current else ""
    if cur_host == ip:
        return None
    set_peer_endpoint(iface, peer, desired)
    return f"{row.get('id')}: endpoint {cur_host or '?'} → {ip}"


def refresh_all(admin_dir: Path) -> list[str]:
    routing = rc.read_routing(admin_dir)
    notes: list[str] = []
    for row in routing.get("custom_exits") or []:
        if not isinstance(row, dict):
            continue
        try:
            note = refresh_exit_endpoint(row)
        except Exception as exc:  # noqa: BLE001
            note = f"{row.get('id')}: {exc}"
        if note:
            notes.append(note)
            log.info(note)
    return notes


def start_watchdog(admin_dir: Path, interval_sec: int = WATCH_INTERVAL_SEC) -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()

    def loop() -> None:
        # first pass after short delay (container may still be starting)
        if _stop.wait(5):
            return
        while True:
            try:
                refresh_all(admin_dir)
            except Exception:  # noqa: BLE001
                log.exception("ddns watchdog")
            if _stop.wait(interval_sec):
                return

    _thread = threading.Thread(target=loop, name="exit-ddns-watchdog", daemon=True)
    _thread.start()


def stop_watchdog() -> None:
    _stop.set()
