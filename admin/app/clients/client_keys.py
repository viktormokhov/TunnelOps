"""Persist AWG client private keys for config export (admin-created / reissued)."""
import json
import os
from pathlib import Path

CLIENT_KEYS_FILE = "client_keys.json"


def keys_path(admin_dir: Path) -> Path:
    return admin_dir / CLIENT_KEYS_FILE


def read_keys(admin_dir: Path) -> dict[str, str]:
    path = keys_path(admin_dir)
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        str(client_id).strip(): str(private_key).strip()
        for client_id, private_key in data.items()
        if str(client_id).strip() and str(private_key).strip()
    }


def write_keys(admin_dir: Path, keys: dict[str, str]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    path = keys_path(admin_dir)
    path.write_text(json.dumps(keys, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def save_key(admin_dir: Path, client_id: str, private_key: str) -> None:
    client_id = (client_id or "").strip()
    private_key = (private_key or "").strip()
    if not client_id or not private_key:
        raise ValueError("client_id and private_key are required")
    keys = read_keys(admin_dir)
    keys[client_id] = private_key
    write_keys(admin_dir, keys)


def delete_key(admin_dir: Path, client_id: str) -> bool:
    client_id = (client_id or "").strip()
    keys = read_keys(admin_dir)
    if client_id not in keys:
        return False
    del keys[client_id]
    write_keys(admin_dir, keys)
    return True


def get_key(admin_dir: Path, client_id: str) -> str | None:
    return read_keys(admin_dir).get((client_id or "").strip())


def prune_stale_keys(admin_dir: Path, active_client_ids: set[str]) -> list[str]:
    """Удаляет ключи peer'ов, которых уже нет в clientsTable."""
    want = {cid.strip() for cid in active_client_ids if (cid or "").strip()}
    keys = read_keys(admin_dir)
    removed = [cid for cid in keys if cid not in want]
    if not removed:
        return []
    for cid in removed:
        del keys[cid]
    write_keys(admin_dir, keys)
    return removed