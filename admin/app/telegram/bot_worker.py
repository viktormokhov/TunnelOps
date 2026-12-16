"""Long-polling Telegram-бота + алерты."""

import logging
import re
import threading
import time
from pathlib import Path
from typing import Any

from app.exits import exit_tunnel as et
from app.routing import routing_config as rc
from app.telegram import alerts
from app.telegram import api_client as tg
from app.telegram import settings_store as store

log = logging.getLogger("telegram.bot")

_stop = threading.Event()
_thread: threading.Thread | None = None
_rate: dict[str, float] = {}
RATE_SEC = 2.0
_START_RE = re.compile(r"^/start(?:@\w+)?(?:\s+(\S+))?$", re.I)
_CMD_RE = re.compile(r"^/(status|exits|health|help|unpair)(?:@\w+)?(?:\s|$)", re.I)


def _rate_ok(chat_id: str) -> bool:
    now = time.time()
    last = float(_rate.get(chat_id) or 0)
    if now - last < RATE_SEC:
        return False
    _rate[chat_id] = now
    if len(_rate) > 500:
        cutoff = now - 60
        for k in list(_rate):
            if _rate[k] < cutoff:
                del _rate[k]
    return True


def _fmt_exits(admin_dir: Path) -> str:
    routing = rc.read_routing(admin_dir)
    rows = et.load_routing_tunnels(admin_dir, routing)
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
            live["endpoint"] = tun["endpoint"]
        row["tunnel_status"] = live
    et.attach_host_reachability(rows)
    if not rows:
        return "Exits: none"
    lines = ["Exits:"]
    for row in rows:
        eid = str(row.get("id") or "")
        label = str(row.get("label") or eid)
        live = row.get("tunnel_status") if isinstance(row.get("tunnel_status"), dict) else {}
        healthy = live.get("healthy")
        if healthy is None:
            age = live.get("handshake_age_sec")
            try:
                healthy = age is not None and float(age) < 180
            except (TypeError, ValueError):
                healthy = None
        tun = "up" if healthy else ("down" if healthy is False else "?")
        host = live.get("host_reachable")
        host_s = "ok" if host is True else ("fail" if host is False else "?")
        lines.append(f"• {label} (`{eid}`): tunnel={tun} host={host_s}")
    return "\n".join(lines)


def _fmt_health() -> str:
    try:
        from app.services.singbox_util import host_netns_container
        from app.infra import dockerutil

        core = host_netns_container()
    except Exception:
        core = "vpn-core"
        dockerutil = None  # type: ignore
    lines = ["Health:"]
    for name in (core, "sing-box-router", "amnezia-awg2", "tunnel-ops"):
        try:
            if dockerutil is None:
                raise RuntimeError("no docker")
            r = dockerutil.run(
                ["docker", "inspect", "-f", "{{.State.Running}}", name],
                timeout=5,
                check=False,
            )
            running = (r.stdout or "").strip().lower() == "true" and r.returncode == 0
            lines.append(f"• {name}: {'ok' if running else 'down'}")
        except Exception:
            lines.append(f"• {name}: ?")
    return "\n".join(lines)


def _fmt_status(admin_dir: Path) -> str:
    return f"TunnelOps status\n\n{_fmt_health()}\n\n{_fmt_exits(admin_dir)}"


def _help_text() -> str:
    return (
        "TunnelOps bot (read-only)\n"
        "/status — enter + exits\n"
        "/exits — exit tunnels/hosts\n"
        "/health — core containers\n"
        "/unpair — remove this chat from allowlist\n"
        "/help — this text\n"
        "Pair: /start <code> from admin Settings"
    )


def _start_hint(admin_dir: Path, chat_id: str) -> str:
    pub = store.public_settings(admin_dir)
    if pub.get("pairing_active"):
        return (
            f"Your chat id: `{chat_id}`\n"
            "Send `/start <code>` from admin Settings → Telegram → Pair bot."
        )
    return (
        f"Your chat id: `{chat_id}`\n"
        "Add this id in admin Settings → Telegram, "
        "or click Pair bot and send `/start <code>`."
    )


def _handle_message(admin_dir: Path, token: str, msg: dict[str, Any]) -> None:
    chat = msg.get("chat") if isinstance(msg.get("chat"), dict) else {}
    chat_id = str(chat.get("id") or "").strip()
    text = str(msg.get("text") or "").strip()
    if not chat_id or not text:
        return

    start = _START_RE.match(text)
    if start:
        code = (start.group(1) or "").strip()
        if code:
            if store.try_consume_pairing(admin_dir, code, chat_id):
                tg.send_message(token, chat_id, "Paired. Use /status /exits /health")
                log.info("telegram paired chat_id=%s", chat_id)
            else:
                tg.send_message(
                    token,
                    chat_id,
                    "Invalid or expired code. Generate a new one in Settings → Telegram.",
                )
            return
        if store.is_allowed_chat(admin_dir, chat_id):
            tg.send_message(token, chat_id, "Already paired.\n\n" + _help_text())
            return
        tg.send_message(token, chat_id, _start_hint(admin_dir, chat_id))
        return

    if not store.is_allowed_chat(admin_dir, chat_id):
        return
    if not _rate_ok(chat_id):
        return

    m = _CMD_RE.match(text)
    if not m:
        tg.send_message(token, chat_id, _help_text())
        return
    cmd = m.group(1).lower()
    if cmd == "help":
        tg.send_message(token, chat_id, _help_text())
    elif cmd == "status":
        tg.send_message(token, chat_id, _fmt_status(admin_dir))
    elif cmd == "exits":
        tg.send_message(token, chat_id, _fmt_exits(admin_dir))
    elif cmd == "health":
        tg.send_message(token, chat_id, _fmt_health())
    elif cmd == "unpair":
        store.remove_chat(admin_dir, chat_id)
        tg.send_message(token, chat_id, "Unpaired.")


def _process_updates(admin_dir: Path, token: str) -> None:
    offset = store.get_offset(admin_dir)
    data = tg.get_updates(token, offset=offset, timeout=25)
    if not data.get("ok"):
        # temporary network / 409 — короткая пауза
        time.sleep(3)
        return
    results = data.get("result") if isinstance(data.get("result"), list) else []
    max_id = offset
    for upd in results:
        if not isinstance(upd, dict):
            continue
        uid = int(upd.get("update_id") or 0)
        if uid >= max_id:
            max_id = uid + 1
        msg = upd.get("message")
        if isinstance(msg, dict):
            try:
                _handle_message(admin_dir, token, msg)
            except Exception as exc:
                log.warning("telegram handle failed: %s", exc)
    if max_id != offset:
        store.set_offset(admin_dir, max_id)


def _loop(admin_dir: Path) -> None:
    log.info("telegram bot worker started")
    while not _stop.is_set():
        try:
            pub = store.public_settings(admin_dir)
            if not pub.get("enabled") or not pub.get("bot_token_configured"):
                _stop.wait(5)
                continue
            token = store.resolve_bot_token(admin_dir)
            if not token:
                _stop.wait(5)
                continue
            try:
                alerts.check_and_notify(admin_dir)
            except Exception as exc:
                log.warning("telegram alerts: %s", exc)
            _process_updates(admin_dir, token)
        except Exception as exc:
            log.warning("telegram worker: %s", exc)
            _stop.wait(5)
    log.info("telegram bot worker stopped")


def start_watchdog(admin_dir: Path) -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(
        target=_loop,
        args=(admin_dir,),
        name="telegram-bot",
        daemon=True,
    )
    _thread.start()


def stop_watchdog() -> None:
    _stop.set()
