"""Хранение настроек Telegram-бота (токен encrypted)."""

import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path
from typing import Any

from app.routing.secret_store import decrypt_text, encrypt_text

ENC_PREFIX = "enc:v1:"
FILE_NAME = "telegram_settings.json"


def _wrap_secret(plain: str | None) -> str:
    text = "" if plain is None else str(plain)
    if not text or text.startswith(ENC_PREFIX):
        return text
    return ENC_PREFIX + encrypt_text(text)


def _unwrap_secret(token: str | None) -> str:
    text = "" if token is None else str(token)
    if not text:
        return ""
    if not text.startswith(ENC_PREFIX):
        return text
    return decrypt_text(text[len(ENC_PREFIX) :])


PAIRING_TTL_SEC = 15 * 60

NOTIFY_KEYS = (
    "exit_tunnel",
    "exit_host",
    "enter_health",
    "updates_available",
    "job_failed",
    "client_online",
)

DEFAULT_NOTIFY: dict[str, bool] = {
    "exit_tunnel": True,
    "exit_host": True,
    "enter_health": True,
    "updates_available": True,
    "job_failed": True,
    "client_online": False,
}


def settings_path(admin_dir: Path) -> Path:
    return admin_dir / FILE_NAME


def _default() -> dict[str, Any]:
    return {
        "enabled": False,
        "bot_token_enc": "",
        "chat_ids": [],
        "notify": dict(DEFAULT_NOTIFY),
        "pairing": {},
        "offset": 0,
    }


def _normalize_notify(raw: Any) -> dict[str, bool]:
    out = dict(DEFAULT_NOTIFY)
    if not isinstance(raw, dict):
        return out
    for key in NOTIFY_KEYS:
        if key in raw:
            out[key] = bool(raw[key])
    return out


def _normalize_chat_ids(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        cid = str(item or "").strip()
        if not cid or not cid.lstrip("-").isdigit() or cid in seen:
            continue
        seen.add(cid)
        out.append(cid)
    return out


def _load_raw(admin_dir: Path) -> dict[str, Any]:
    path = settings_path(admin_dir)
    if not path.exists():
        return _default()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return _default()
    if not isinstance(data, dict):
        return _default()
    base = _default()
    base.update(data)
    base["notify"] = _normalize_notify(data.get("notify"))
    base["chat_ids"] = _normalize_chat_ids(data.get("chat_ids"))
    base["enabled"] = bool(data.get("enabled"))
    base["offset"] = int(data.get("offset") or 0)
    pairing = data.get("pairing") if isinstance(data.get("pairing"), dict) else {}
    base["pairing"] = {
        "code_hash": str(pairing.get("code_hash") or ""),
        "expires_at": float(pairing.get("expires_at") or 0),
    }
    return base


def _save_raw(admin_dir: Path, data: dict[str, Any]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    path = settings_path(admin_dir)
    path.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def public_settings(admin_dir: Path) -> dict[str, Any]:
    """Ответ API без токена."""
    data = _load_raw(admin_dir)
    pairing = data.get("pairing") or {}
    expires = float(pairing.get("expires_at") or 0)
    return {
        "enabled": bool(data.get("enabled")),
        "bot_token_configured": bool(data.get("bot_token_enc")),
        "bot_token": "",
        "chat_ids": list(data.get("chat_ids") or []),
        "notify": _normalize_notify(data.get("notify")),
        "pairing_active": bool(pairing.get("code_hash")) and expires > time.time(),
        "pairing_expires_at": expires if expires > time.time() else 0,
    }


def resolve_bot_token(admin_dir: Path) -> str:
    data = _load_raw(admin_dir)
    return _unwrap_secret(str(data.get("bot_token_enc") or ""))


def write_settings(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    """Сохранить настройки; пустой bot_token не затирает существующий."""
    current = _load_raw(admin_dir)
    enabled = bool(body.get("enabled", current.get("enabled")))
    notify = _normalize_notify(body.get("notify", current.get("notify")))
    if "chat_ids" in body:
        chat_ids = _normalize_chat_ids(body.get("chat_ids"))
    else:
        chat_ids = list(current.get("chat_ids") or [])

    token_enc = str(current.get("bot_token_enc") or "")
    if "bot_token" in body:
        raw = str(body.get("bot_token") or "").strip()
        if raw:
            token_enc = _wrap_secret(raw)
        elif raw == "" and body.get("clear_token"):
            token_enc = ""

    out = {
        "enabled": enabled,
        "bot_token_enc": (
            token_enc
            if token_enc.startswith(ENC_PREFIX) or not token_enc
            else _wrap_secret(token_enc)
        ),
        "chat_ids": chat_ids,
        "notify": notify,
        "pairing": current.get("pairing") or {},
        "offset": int(current.get("offset") or 0),
    }
    if out["bot_token_enc"] and not str(out["bot_token_enc"]).startswith(ENC_PREFIX):
        out["bot_token_enc"] = _wrap_secret(str(out["bot_token_enc"]))
    _save_raw(admin_dir, out)
    return public_settings(admin_dir)


def set_offset(admin_dir: Path, offset: int) -> None:
    data = _load_raw(admin_dir)
    data["offset"] = max(0, int(offset))
    _save_raw(admin_dir, data)


def get_offset(admin_dir: Path) -> int:
    return int(_load_raw(admin_dir).get("offset") or 0)


def _hash_code(code: str) -> str:
    return hashlib.sha256(code.encode("utf-8")).hexdigest()


def create_pairing_code(admin_dir: Path) -> dict[str, Any]:
    """Одноразовый код привязки chat; TTL 15 мин."""
    code = secrets.token_hex(4)
    data = _load_raw(admin_dir)
    data["pairing"] = {
        "code_hash": _hash_code(code),
        "expires_at": time.time() + PAIRING_TTL_SEC,
    }
    _save_raw(admin_dir, data)
    return {
        "code": code,
        "expires_at": data["pairing"]["expires_at"],
        "ttl_sec": PAIRING_TTL_SEC,
    }


def try_consume_pairing(admin_dir: Path, code: str, chat_id: str) -> bool:
    """Проверить код и добавить chat_id в allowlist."""
    cid = str(chat_id or "").strip()
    raw_code = str(code or "").strip().lower()
    if not cid or not raw_code:
        return False
    data = _load_raw(admin_dir)
    pairing = data.get("pairing") or {}
    expected = str(pairing.get("code_hash") or "")
    expires = float(pairing.get("expires_at") or 0)
    if not expected or expires < time.time():
        return False
    if not hmac.compare_digest(expected, _hash_code(raw_code)):
        return False
    chats = _normalize_chat_ids(data.get("chat_ids"))
    if cid not in chats:
        chats.append(cid)
    data["chat_ids"] = chats
    data["pairing"] = {}
    _save_raw(admin_dir, data)
    return True


def is_allowed_chat(admin_dir: Path, chat_id: str) -> bool:
    cid = str(chat_id or "").strip()
    return cid in set(_load_raw(admin_dir).get("chat_ids") or [])


def add_chat(admin_dir: Path, chat_id: str) -> dict[str, Any]:
    """Добавить chat_id в allowlist вручную."""
    data = _load_raw(admin_dir)
    chats = _normalize_chat_ids(data.get("chat_ids"))
    cid = str(chat_id or "").strip()
    if cid and cid.lstrip("-").isdigit() and cid not in chats:
        chats.append(cid)
    data["chat_ids"] = chats
    _save_raw(admin_dir, data)
    return public_settings(admin_dir)


def remove_chat(admin_dir: Path, chat_id: str) -> dict[str, Any]:
    data = _load_raw(admin_dir)
    cid = str(chat_id or "").strip()
    data["chat_ids"] = [c for c in (data.get("chat_ids") or []) if c != cid]
    _save_raw(admin_dir, data)
    return public_settings(admin_dir)
