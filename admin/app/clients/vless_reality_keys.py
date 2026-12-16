"""Секреты Reality для клиентского VLESS inbound на enter."""

import json
import os
from pathlib import Path
from typing import Any

from app.config import paths
from app.exits import exit_vless as ev
from app.routing.secret_store import unwrap_secret, wrap_secret


def secrets_path(admin_dir: Path) -> Path:
    return admin_dir / paths.VLESS_REALITY_KEYS_FILE


def load_secrets(admin_dir: Path) -> dict[str, str] | None:
    path = secrets_path(admin_dir)
    if not path.exists():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(raw, dict):
        return None
    priv_raw = str(raw.get("private_key") or "").strip()
    try:
        priv = unwrap_secret(priv_raw)
    except Exception:
        priv = ""
    pub = str(raw.get("public_key") or "").strip()
    short_id = str(raw.get("short_id") or "").strip().lower()
    if not priv or not pub:
        return None
    out = {
        "private_key": priv,
        "public_key": pub,
        "short_id": short_id,
    }
    # legacy plaintext → enc:v1
    if priv_raw and not priv_raw.startswith("enc:v1:"):
        return save_secrets(admin_dir, out)
    return out


def save_secrets(admin_dir: Path, data: dict[str, Any]) -> dict[str, str]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    priv = str(data.get("private_key") or "").strip()
    pub = str(data.get("public_key") or "").strip()
    short_id = str(data.get("short_id") or "").strip().lower()
    disk = {
        "private_key": wrap_secret(priv) if priv else "",
        "public_key": pub,
        "short_id": short_id,
    }
    path = secrets_path(admin_dir)
    path.write_text(json.dumps(disk, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return {"private_key": priv, "public_key": pub, "short_id": short_id}


def _normalize_short_id(raw: str | None) -> str:
    """sing-box Reality short_id: even-length hex, max 8 bytes (16 chars)."""
    sid = "".join(ch for ch in str(raw or "").strip().lower() if ch in "0123456789abcdef")
    if len(sid) > 16:
        sid = sid[:16]
    if len(sid) % 2:
        sid = sid[:-1]
    return sid or ev.generate_short_id()


def _keys_safe(priv: str, pub: str) -> bool:
    return bool(priv and pub and priv[:1] not in "-+" and pub[:1] not in "-+")


def ensure_secrets(admin_dir: Path, *, short_id: str | None = None) -> dict[str, str]:
    """Вернуть существующие секреты или сгенерировать новые."""
    existing = load_secrets(admin_dir)
    wanted_sid = _normalize_short_id(short_id) if (short_id or "").strip() else ""
    if existing and _keys_safe(existing.get("private_key") or "", existing.get("public_key") or ""):
        cur = _normalize_short_id(existing.get("short_id"))
        if wanted_sid and cur != wanted_sid:
            existing["short_id"] = wanted_sid
            return save_secrets(admin_dir, existing)
        if cur != (existing.get("short_id") or ""):
            existing["short_id"] = cur
            return save_secrets(admin_dir, existing)
        return existing
    kp = ev.generate_reality_keypair()
    sid = wanted_sid or _normalize_short_id((existing or {}).get("short_id")) or ev.generate_short_id()
    return save_secrets(
        admin_dir,
        {
            "private_key": kp["private_key"],
            "public_key": kp["public_key"],
            "short_id": sid,
        },
    )


def public_meta(admin_dir: Path) -> dict[str, str]:
    """Публичные поля для UI (без private_key)."""
    sec = load_secrets(admin_dir) or {}
    return {
        "public_key": sec.get("public_key") or "",
        "short_id": sec.get("short_id") or "",
    }
