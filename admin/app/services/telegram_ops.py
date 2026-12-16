"""API-фасад Telegram-бота."""

from app.telegram import api_client as tg
from app.telegram import settings_store as store

from . import _common
from ._common import ensure_admin_files


def get_telegram_settings() -> dict:
    ensure_admin_files()
    return store.public_settings(_common.ADMIN_DIR)


def save_telegram_settings(body: dict) -> dict:
    ensure_admin_files()
    return store.write_settings(_common.ADMIN_DIR, body or {})


def test_telegram_settings() -> dict:
    """Отправить тестовое сообщение во все allowlist chat_id."""
    ensure_admin_files()
    admin_dir = _common.ADMIN_DIR
    pub = store.public_settings(admin_dir)
    token = store.resolve_bot_token(admin_dir)
    if not token:
        return {"ok": False, "error": "bot token not configured"}
    me = tg.get_me(token)
    if not me.get("ok"):
        return {
            "ok": False,
            "error": str(me.get("description") or "getMe failed"),
        }
    chats = list(pub.get("chat_ids") or [])
    if not chats:
        return {
            "ok": True,
            "bot": (me.get("result") or {}).get("username"),
            "sent": 0,
            "hint": "add chat id or pair with /start <code>",
        }
    sent = 0
    errors: list[str] = []
    for cid in chats:
        res = tg.send_message(token, cid, "TunnelOps: test OK")
        if res.get("ok"):
            sent += 1
        else:
            errors.append(f"{cid}: {res.get('description') or 'fail'}")
    return {
        "ok": sent > 0 and not errors,
        "bot": (me.get("result") or {}).get("username"),
        "sent": sent,
        "errors": errors,
    }


def create_telegram_pairing() -> dict:
    ensure_admin_files()
    return store.create_pairing_code(_common.ADMIN_DIR)


def remove_telegram_chat(chat_id: str) -> dict:
    ensure_admin_files()
    return store.remove_chat(_common.ADMIN_DIR, chat_id)
