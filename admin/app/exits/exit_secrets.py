import json
import os
from pathlib import Path
from typing import Any

MASK = "***"


def secrets_dir(admin_dir: Path) -> Path:
    return admin_dir / "secrets" / "exits"


def secrets_path(admin_dir: Path, exit_id: str) -> Path:
    return secrets_dir(admin_dir) / f"{exit_id}.json"


def save_secrets(admin_dir: Path, exit_id: str, data: dict[str, Any]) -> Path:
    secrets_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    path = secrets_path(admin_dir, exit_id)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.chmod(path, 0o600)
    return path


def load_secrets(admin_dir: Path, exit_id: str) -> dict[str, Any] | None:
    path = secrets_path(admin_dir, exit_id)
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else None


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