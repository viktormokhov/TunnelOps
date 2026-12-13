"""Лимит одновременных VLESS-сессий через Clash API."""

import json
import logging
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from app.clients import vless_clients as vc
from app.config.settings import settings

log = logging.getLogger(__name__)

WATCH_INTERVAL_SEC = 8
_stop = threading.Event()
_thread: threading.Thread | None = None


def _clash_headers() -> dict[str, str]:
    secret = (settings.clash_api_secret or "").strip()
    return {"Authorization": f"Bearer {secret}"} if secret else {}


def fetch_connections() -> list[dict[str, Any]]:
    """Активные коннекты Clash Meta API (пустой список если API недоступен)."""
    base = (settings.clash_api_url or "").rstrip("/")
    if not base:
        return []
    url = f"{base}/connections"
    req = urllib.request.Request(url, headers=_clash_headers())
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return []
    conns = data.get("connections") if isinstance(data, dict) else None
    return [c for c in (conns or []) if isinstance(c, dict)]


def _close_connection(conn_id: str) -> bool:
    base = (settings.clash_api_url or "").rstrip("/")
    if not base or not conn_id:
        return False
    url = f"{base}/connections/{urllib.parse.quote(conn_id)}"
    req = urllib.request.Request(url, method="DELETE", headers=_clash_headers())
    try:
        with urllib.request.urlopen(req, timeout=2) as resp:
            return 200 <= resp.status < 300
    except urllib.error.HTTPError as exc:
        return 200 <= exc.code < 300
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def enforce_once(admin_dir: Path) -> list[str]:
    """Закрыть лишние коннекты; вернуть закрытые id."""
    limits = vc.session_limits(admin_dir)
    if not limits or all(v <= 0 for v in limits.values()):
        return []
    conns = fetch_connections()
    if not conns:
        return []
    # Skip if no connection exposes user (can't enforce safely).
    if not any((c.get("metadata") or {}).get("user") for c in conns):
        return []
    kill_ids = vc.pick_excess_connection_ids(conns, limits)
    closed: list[str] = []
    for cid in kill_ids:
        if _close_connection(cid):
            closed.append(cid)
    return closed


def start_watchdog(admin_dir: Path, interval_sec: int = WATCH_INTERVAL_SEC) -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()

    def loop() -> None:
        if _stop.wait(5):
            return
        while True:
            try:
                closed = enforce_once(admin_dir)
                if closed:
                    log.info("vless session watch closed %s", ",".join(closed[:8]))
            except Exception:  # noqa: BLE001
                log.exception("vless session watchdog")
            if _stop.wait(interval_sec):
                return

    _thread = threading.Thread(target=loop, name="vless-session-watchdog", daemon=True)
    _thread.start()


def stop_watchdog() -> None:
    _stop.set()
