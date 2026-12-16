"""Edge-triggered алерты по exit/host/health."""

import logging
import time
from pathlib import Path
from typing import Any

from app.exits import exit_tunnel as et
from app.routing import routing_config as rc
from app.telegram import api_client as tg
from app.telegram import settings_store as store

log = logging.getLogger("telegram.alerts")

_state: dict[str, Any] = {"exits": {}, "enter_ok": None, "last_check": 0.0}
COOLDOWN_SEC = 120
ALERT_INTERVAL_SEC = 45


def _exit_rows(admin_dir: Path) -> list[dict[str, Any]]:
    routing = rc.read_routing(admin_dir)
    return et.load_routing_tunnels(admin_dir, routing)


def _online_from_status(live: dict[str, Any]) -> bool | None:
    if "healthy" in live:
        return bool(live.get("healthy"))
    age = live.get("handshake_age_sec")
    if age is not None:
        try:
            return float(age) < 180
        except (TypeError, ValueError):
            pass
    hs = live.get("latest_handshake")
    if hs not in (None, "", 0, "0"):
        try:
            return (time.time() - float(hs)) < 180
        except (TypeError, ValueError):
            pass
    if live.get("up") is False:
        return False
    return None


def _snapshot_exits(admin_dir: Path) -> dict[str, dict[str, Any]]:
    rows = _exit_rows(admin_dir)
    ifaces = [
        str(r.get("interface") or "").strip()
        for r in rows
        if str(r.get("protocol") or "awg").lower() != "vless-reality"
        and str(r.get("interface") or "").strip()
    ]
    statuses = et.all_tunnel_statuses(ifaces) if ifaces else {}
    for row in rows:
        iface = str(row.get("interface") or "").strip()
        proto = str(row.get("protocol") or "awg").lower()
        live = dict(statuses.get(iface) or {}) if proto != "vless-reality" else {}
        tun = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else {}
        if tun.get("endpoint") and not live.get("endpoint"):
            live["endpoint"] = tun.get("endpoint")
        prev = row.get("tunnel_status") if isinstance(row.get("tunnel_status"), dict) else {}
        if prev:
            for k, v in prev.items():
                live.setdefault(k, v)
        row["tunnel_status"] = live
    et.attach_host_reachability(rows)
    out: dict[str, dict[str, Any]] = {}
    for row in rows:
        eid = str(row.get("id") or "").strip()
        if not eid:
            continue
        live = row.get("tunnel_status") if isinstance(row.get("tunnel_status"), dict) else {}
        out[eid] = {
            "label": str(row.get("label") or eid),
            "online": _online_from_status(live),
            "host": live.get("host_reachable"),
        }
    return out


def _docker_running(name: str) -> bool | None:
    if not name:
        return None
    try:
        from app.infra import dockerutil

        r = dockerutil.run(
            ["docker", "inspect", "-f", "{{.State.Running}}", name],
            timeout=5,
            check=False,
        )
        out = (r.stdout or "").strip().lower()
        if r.returncode != 0:
            return None
        if out == "true":
            return True
        if out == "false":
            return False
    except Exception:
        return None
    return None


def _enter_health_ok() -> bool | None:
    """True/False если удалось проверить; None — неизвестно."""
    try:
        from app.services.singbox_util import host_netns_container

        core = host_netns_container()
    except Exception:
        core = "vpn-core"
    seen = 0
    bad = 0
    for name in (core, "sing-box-router"):
        st = _docker_running(name)
        if st is None:
            continue
        seen += 1
        if not st:
            bad += 1
    if not seen:
        return None
    return bad == 0


def _broadcast(admin_dir: Path, text: str) -> None:
    token = store.resolve_bot_token(admin_dir)
    data = store.public_settings(admin_dir)
    if not token or not data.get("enabled"):
        return
    for cid in data.get("chat_ids") or []:
        try:
            tg.send_message(token, str(cid), text)
        except Exception as exc:
            log.warning("telegram alert send failed chat=%s: %s", cid, exc)


def check_and_notify(admin_dir: Path, *, force: bool = False) -> list[str]:
    """Сравнить снимок с прошлым; вернуть отправленные тексты (для тестов)."""
    now = time.time()
    if not force and (now - float(_state.get("last_check") or 0)) < ALERT_INTERVAL_SEC:
        return []
    _state["last_check"] = now

    pub = store.public_settings(admin_dir)
    if not pub.get("enabled") or not pub.get("bot_token_configured"):
        return []
    if not pub.get("chat_ids"):
        return []
    notify = pub.get("notify") or {}
    sent: list[str] = []

    prev_exits: dict[str, dict[str, Any]] = _state.get("exits") or {}
    cur_exits = _snapshot_exits(admin_dir)

    if notify.get("exit_tunnel"):
        for eid, cur in cur_exits.items():
            prev = prev_exits.get(eid) or {}
            if prev.get("online") is True and cur.get("online") is False:
                msg = f"⚠️ Exit tunnel DOWN: {cur['label']} (`{eid}`)"
                _broadcast(admin_dir, msg)
                sent.append(msg)
            elif prev.get("online") is False and cur.get("online") is True:
                msg = f"✅ Exit tunnel UP: {cur['label']} (`{eid}`)"
                _broadcast(admin_dir, msg)
                sent.append(msg)

    if notify.get("exit_host"):
        for eid, cur in cur_exits.items():
            prev = prev_exits.get(eid) or {}
            if prev.get("host") is True and cur.get("host") is False:
                msg = f"⚠️ Exit host unreachable: {cur['label']} (`{eid}`)"
                _broadcast(admin_dir, msg)
                sent.append(msg)
            elif prev.get("host") is False and cur.get("host") is True:
                msg = f"✅ Exit host OK: {cur['label']} (`{eid}`)"
                _broadcast(admin_dir, msg)
                sent.append(msg)

    if notify.get("enter_health"):
        cur_enter = _enter_health_ok()
        prev_enter = _state.get("enter_ok")
        if prev_enter is True and cur_enter is False:
            msg = "⚠️ Enter node unhealthy (core containers)"
            _broadcast(admin_dir, msg)
            sent.append(msg)
        elif prev_enter is False and cur_enter is True:
            msg = "✅ Enter node healthy again"
            _broadcast(admin_dir, msg)
            sent.append(msg)
        _state["enter_ok"] = cur_enter

    _state["exits"] = cur_exits
    return sent


def reset_state() -> None:
    """Сброс для тестов."""
    _state.clear()
    _state.update({"exits": {}, "enter_ok": None, "last_check": 0.0})
