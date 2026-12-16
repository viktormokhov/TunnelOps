"""Watchdog failover: при смене набора мёртвых exit пересобирает правила sing-box."""

import logging
import threading
from pathlib import Path

from app.clients import clients_config as cc
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc

log = logging.getLogger("exit_failover")

WATCH_INTERVAL_SEC = 30
_stop = threading.Event()
_thread: threading.Thread | None = None


def current_unhealthy(admin_dir: Path) -> frozenset[str]:
    """Мёртвые exit среди используемых в маршрутизации и клиентских exit."""
    routing = rc.read_routing(admin_dir)
    return frozenset(
        et.unhealthy_outbounds_for_routing(
            routing,
            client_exits=cc.exits_by_vpn(admin_dir),
            admin_dir=admin_dir,
        ),
    )


def should_apply(current: frozenset[str], previous: frozenset[str] | None, applied: frozenset[str]) -> bool:
    """Применять, когда набор мёртвых стабилен два тика подряд и отличается от применённого."""
    return current == previous and current != applied


def start_watchdog(admin_dir: Path, interval_sec: int = WATCH_INTERVAL_SEC) -> None:
    """Запустить фоновый поток failover/failback клиентских exit."""
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()

    def loop() -> None:
        from app.services.apply import apply_changes

        applied: frozenset[str] = frozenset()
        previous: frozenset[str] | None = None
        if _stop.wait(15):
            return
        while True:
            try:
                current = current_unhealthy(admin_dir)
                if should_apply(current, previous, applied):
                    log.info("exit health changed %s → %s, apply", sorted(applied), sorted(current))
                    apply_changes()
                    applied = current
                previous = current
            except Exception:  # noqa: BLE001
                log.exception("exit failover watchdog")
            if _stop.wait(interval_sec):
                return

    _thread = threading.Thread(target=loop, name="exit-failover-watchdog", daemon=True)
    _thread.start()


def stop_watchdog() -> None:
    """Остановить watchdog."""
    _stop.set()
