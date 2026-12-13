"""GET /api/boot — поля, которые раньше приходили только из Jinja index()."""

from pathlib import Path

import pytest

from app.config.settings import settings
from app.api.overview import boot_payload


def test_boot_payload_fields(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    admin = tmp_path / "admin"
    admin.mkdir()
    (admin / "protocols.json").write_text(
        '{"amnezia": {"dns_primary": "10.8.1.252", "dns_secondary": "1.1.1.1"}}\n',
        encoding="utf-8",
    )
    monkeypatch.setattr(settings, "sing_box_dir", str(tmp_path))
    monkeypatch.setattr(settings, "enable_lan_access", True)
    monkeypatch.setattr(settings, "adguard_ui_url", "http://10.8.1.252:3000/")

    data = boot_payload()
    assert data == {
        "enable_lan_access": True,
        "adguard_ui_url": "http://10.8.1.252:3000/",
        "dns_primary": "10.8.1.252",
        "dns_secondary": "1.1.1.1",
    }
    assert "i18n" not in data
