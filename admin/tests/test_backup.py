
import json

import pytest

from app import backup as bk


def test_build_backup_collects_admin_files(admin_dir, monkeypatch):
    (admin_dir / "routing.json").write_text('{"default_exit":"alpha"}', encoding="utf-8")
    (admin_dir / "clients.json").write_text('{"aliases":[]}', encoding="utf-8")
    (admin_dir / "geo-blocked-domains.txt").write_text("||example.com\n", encoding="utf-8")

    monkeypatch.setattr(bk, "_admin_dir", lambda: admin_dir)
    monkeypatch.setattr(bk, "_list_amnezia_awg_files", lambda: [])
    payload = bk.build_backup(include_amnezia=False)

    assert payload["format"] == bk.BACKUP_FORMAT
    assert payload["version"] == bk.BACKUP_VERSION
    assert payload["files"]["admin/routing.json"].startswith("{")
    assert "admin/clients.json" in payload["files"]
    assert "admin/geo-blocked-domains.txt" in payload["files"]


def test_restore_files_roundtrip(admin_dir, monkeypatch):
    routing = {"default_exit": "alpha", "domain_routes": [], "custom_exits": []}
    clients = {"aliases": [{"vpn_ip": "10.8.1.2", "alias": "a"}], "blocks": [], "client_exits": [], "disabled": []}
    payload = {
        "format": bk.BACKUP_FORMAT,
        "version": bk.BACKUP_VERSION,
        "created_at": "2026-01-01T00:00:00+00:00",
        "files": {
            "admin/routing.json": json.dumps(routing),
            "admin/clients.json": json.dumps(clients),
            "admin/geo-blocked-domains.txt": "||restored.example\n",
        },
    }

    written: dict[str, str] = {}

    def fake_write(name: str, content: str, *, mode: int = 0o600) -> None:
        written[name] = content

    monkeypatch.setattr(bk, "_admin_dir", lambda: admin_dir)
    monkeypatch.setattr(bk, "_write_amnezia_file", fake_write)
    monkeypatch.setattr(bk, "_sync_awg0", lambda: "awg0: syncconf OK")

    result = bk.restore_files(payload)

    assert result["ok"] is True
    assert result["admin_files"] == 3
    assert json.loads((admin_dir / "routing.json").read_text(encoding="utf-8")) == routing
    assert json.loads((admin_dir / "clients.json").read_text(encoding="utf-8")) == clients
    assert (admin_dir / "geo-blocked-domains.txt").read_text(encoding="utf-8") == "||restored.example\n"


def test_restore_files_rejects_invalid_format():
    with pytest.raises(ValueError, match="unsupported backup format"):
        bk.restore_files({"format": "other", "version": 1, "files": {"admin/routing.json": "{}"}})


def test_restore_files_requires_core_files():
    payload = {
        "format": bk.BACKUP_FORMAT,
        "version": bk.BACKUP_VERSION,
        "files": {"admin/geo-blocked-domains.txt": "x"},
    }
    with pytest.raises(ValueError, match="routing.json or clients.json"):
        bk.restore_files(payload)