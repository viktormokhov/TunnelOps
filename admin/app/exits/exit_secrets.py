"""Секреты exit-нод: SSH/туннель/DDNS. Чувствительные поля — enc:v1 at-rest."""

import json
import os
from pathlib import Path
from typing import Any

from app.routing.secret_store import unwrap_secret, wrap_secret

MASK = "***"

# Поля, которые нельзя хранить plaintext на диске.
_SENSITIVE_KEYS = frozenset({
    "ssh_private_key",
    "ssh_password",
    "enter_private_key",
    "exit_private_key",
    "private_key",
    "ddns_token",
    "preshared_key",
    "psk",
})


def secrets_dir(admin_dir: Path) -> Path:
    return admin_dir / "secrets" / "exits"


def secrets_path(admin_dir: Path, exit_id: str) -> Path:
    return secrets_dir(admin_dir) / f"{exit_id}.json"


def _encrypt_record(data: dict[str, Any]) -> dict[str, Any]:
    out = dict(data)
    for key in _SENSITIVE_KEYS:
        if key not in out or out[key] is None:
            continue
        val = out[key]
        if isinstance(val, str) and val and val != MASK:
            out[key] = wrap_secret(val)
    return out


def _decrypt_record(data: dict[str, Any]) -> dict[str, Any]:
    out = dict(data)
    for key in _SENSITIVE_KEYS:
        if key not in out or out[key] is None:
            continue
        val = out[key]
        if isinstance(val, str) and val and val != MASK:
            try:
                out[key] = unwrap_secret(val)
            except Exception:
                # битый ciphertext — не подставлять мусор в SSH
                out[key] = ""
    return out


def save_secrets(admin_dir: Path, exit_id: str, data: dict[str, Any]) -> Path:
    """Сохранить секреты exit (sensitive → enc:v1)."""
    secrets_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    path = secrets_path(admin_dir, exit_id)
    payload = _encrypt_record(data if isinstance(data, dict) else {})
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.chmod(path, 0o600)
    return path


def load_secrets(admin_dir: Path, exit_id: str) -> dict[str, Any] | None:
    """Прочитать секреты exit (enc:v1 → plaintext в памяти)."""
    path = secrets_path(admin_dir, exit_id)
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        return None
    # Миграция legacy plaintext → enc:v1 при первом чтении.
    needs_migrate = False
    for key in _SENSITIVE_KEYS:
        val = data.get(key)
        if isinstance(val, str) and val and val != MASK and not val.startswith("enc:v1:"):
            needs_migrate = True
            break
    plain = _decrypt_record(data)
    if needs_migrate:
        save_secrets(admin_dir, exit_id, plain)
    return plain


def delete_secrets(admin_dir: Path, exit_id: str) -> bool:
    path = secrets_path(admin_dir, exit_id)
    if path.exists():
        path.unlink()
        return True
    return False


def merge_secrets(admin_dir: Path, exit_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    current = load_secrets(admin_dir, exit_id) or {}
    current.update({k: v for k, v in patch.items() if v is not None})
    save_secrets(admin_dir, exit_id, current)
    return current


def stash_tunnel_private_key(admin_dir: Path, exit_id: str, tunnel: dict[str, Any] | None) -> dict[str, Any] | None:
    """Move enter private_key from tunnel dict into secrets; return public tunnel fields."""
    if not isinstance(tunnel, dict):
        return None
    out = dict(tunnel)
    priv = str(out.pop("private_key", "") or "").strip()
    if priv and priv != MASK:
        merge_secrets(admin_dir, exit_id, {"enter_private_key": priv})
    return out


def hydrate_tunnel(admin_dir: Path, exit_id: str, tunnel: dict[str, Any] | None) -> dict[str, Any] | None:
    """Fill private_key (and missing peer) from secrets for live awg conf render."""
    if not isinstance(tunnel, dict):
        return None
    out = dict(tunnel)
    priv = str(out.get("private_key") or "").strip()
    if not priv or priv == MASK:
        sec = load_secrets(admin_dir, exit_id) or {}
        if sec.get("enter_private_key"):
            out["private_key"] = sec["enter_private_key"]
        if not str(out.get("peer_public_key") or "").strip() and sec.get("exit_public_key"):
            out["peer_public_key"] = sec["exit_public_key"]
    return out
