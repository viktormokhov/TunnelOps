"""Full TunnelOps backup/restore for admin config and Amnezia AWG data."""

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config.settings import settings
from app.i18n import t
from app.config import paths

BACKUP_FORMAT = "tunnelops-backup"
BACKUP_VERSION = 1

ADMIN_FILES = paths.ADMIN_BACKUP_FILES
AMNEZIA_DIR = paths.AMNEZIA_DIR
AMNEZIA_STATIC_FILES = paths.AMNEZIA_STATIC_FILES
EXIT_CONF_RE = re.compile(r"^awg-exit[-\w]*\.conf$")


def _admin_dir() -> Path:
    return paths.ADMIN_DIR


def _docker(args: list[str], *, input_text: str | None = None, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    cmd = ["docker", "exec", "-i", settings.amnezia_container, *args]
    return subprocess.run(
        cmd,
        input=input_text,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _read_amnezia_file(name: str) -> str | None:
    path = f"{AMNEZIA_DIR}/{name}"
    r = _docker(["cat", path], timeout=30)
    if r.returncode != 0:
        return None
    return r.stdout


def _write_amnezia_file(name: str, content: str, *, mode: int = 0o600) -> None:
    path = f"{AMNEZIA_DIR}/{name}"
    r = _docker(["tee", path], input_text=content, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"write {path}: {(r.stderr or r.stdout)[:200]}")
    _docker(["chmod", oct(mode)[2:], path], timeout=15)


def _list_amnezia_awg_files() -> list[str]:
    names = list(AMNEZIA_STATIC_FILES)
    r = _docker(["sh", "-c", f"ls -1 {AMNEZIA_DIR} 2>/dev/null"], timeout=20)
    if r.returncode == 0:
        for line in (r.stdout or "").splitlines():
            name = line.strip()
            if name and EXIT_CONF_RE.match(name) and name not in names:
                names.append(name)
    return names


def _sync_awg0() -> str:
    script = f"awg syncconf awg0 <(awg-quick strip {AMNEZIA_DIR}/awg0.conf)"
    r = subprocess.run(
        ["docker", "exec", settings.amnezia_container, "bash", "-lc", script],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        return f"awg syncconf: {(r.stderr or r.stdout)[:120]}"
    return "awg0: syncconf OK"


def build_backup(*, include_amnezia: bool = True) -> dict[str, Any]:
    admin = _admin_dir()
    files: dict[str, str] = {}
    missing: list[str] = []

    for name in ADMIN_FILES:
        path = admin / name
        if path.is_file():
            files[f"admin/{name}"] = path.read_text(encoding="utf-8")
        else:
            missing.append(f"admin/{name}")

    if include_amnezia:
        for name in _list_amnezia_awg_files():
            content = _read_amnezia_file(name)
            if content is None:
                missing.append(f"amnezia/{name}")
            else:
                files[f"amnezia/{name}"] = content

    return {
        "format": BACKUP_FORMAT,
        "version": BACKUP_VERSION,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "files": files,
        "missing": missing,
    }


def _validate_backup(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError(t("err.backup_object"))
    if data.get("format") != BACKUP_FORMAT:
        raise ValueError("unsupported backup format")
    version = data.get("version")
    if version != BACKUP_VERSION:
        raise ValueError(t("err.backup_version", version=version))
    files = data.get("files")
    if not isinstance(files, dict) or not files:
        raise ValueError(t("err.backup_empty"))
    required = {f"admin/{name}" for name in ("routing.json", "clients.json")}
    if not required.issubset(files.keys()):
        raise ValueError("backup is missing routing.json or clients.json")
    return data


def restore_files(data: dict[str, Any]) -> dict[str, Any]:
    payload = _validate_backup(data)
    files: dict[str, str] = payload["files"]
    steps: list[str] = []
    admin = _admin_dir()
    admin.mkdir(parents=True, exist_ok=True)
    admin_count = 0
    amnezia_count = 0

    for key, content in files.items():
        if not isinstance(content, str):
            raise ValueError(t("err.backup_content", key=key))
        if key.startswith("admin/"):
            name = key[len("admin/") :]
            if name not in ADMIN_FILES:
                continue
            path = admin / name
            path.write_text(content, encoding="utf-8")
            if name == "credentials.json":
                try:
                    path.chmod(0o600)
                except OSError:
                    pass
            steps.append(f"admin: {name}")
            admin_count += 1

    awg0_restored = False
    for key, content in files.items():
        if not key.startswith("amnezia/"):
            continue
        name = key[len("amnezia/") :]
        if name == "clientsTable":
            _write_amnezia_file(name, content, mode=0o111)
        else:
            _write_amnezia_file(name, content, mode=0o600)
        steps.append(f"amnezia: {name}")
        amnezia_count += 1
        if name == "awg0.conf":
            awg0_restored = True

    if awg0_restored:
        steps.append(_sync_awg0())

    return {
        "ok": True,
        "steps": steps,
        "admin_files": admin_count,
        "amnezia_files": amnezia_count,
    }