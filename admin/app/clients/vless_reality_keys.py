"""Секреты Reality для клиентского VLESS inbound на enter."""

import json
import os
from pathlib import Path
from typing import Any

from app.config import paths
from app.exits import exit_vless as ev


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
    priv = str(raw.get("private_key") or "").strip()
    pub = str(raw.get("public_key") or "").strip()
    short_id = str(raw.get("short_id") or "").strip().lower()
    if not priv or not pub:
        return None
    return {
        "private_key": priv,
        "public_key": pub,
        "short_id": short_id,
    }


def save_secrets(admin_dir: Path, data: dict[str, Any]) -> dict[str, str]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    out = {
        "private_key": str(data.get("private_key") or "").strip(),
        "public_key": str(data.get("public_key") or "").strip(),
        "short_id": str(data.get("short_id") or "").strip().lower(),
    }
    path = secrets_path(admin_dir)
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return out


def ensure_secrets(admin_dir: Path, *, short_id: str | None = None) -> dict[str, str]:
    """Вернуть существующие секреты или сгенерировать новые."""
    existing = load_secrets(admin_dir)
    wanted_sid = (short_id or "").strip().lower()
    if existing:
        if wanted_sid and existing.get("short_id") != wanted_sid:
            existing["short_id"] = wanted_sid
            return save_secrets(admin_dir, existing)
        return existing
    kp = ev.generate_reality_keypair()
    sid = wanted_sid or ev.generate_short_id()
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
