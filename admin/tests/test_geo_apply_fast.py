"""Geo add/save не гоняет health-probe exit-нод."""

from pathlib import Path

from app.services import geo as geo_mod


def test_add_geo_domain_apply_skips_health_probe(monkeypatch, tmp_path: Path):
    geo_file = tmp_path / "geo-blocked-domains.txt"
    geo_file.write_text("", encoding="utf-8")
    monkeypatch.setattr(geo_mod._common, "GEO_FILE", geo_file)
    monkeypatch.setattr(geo_mod._common, "GEO_HEADER", "# geo\n")
    seen: dict[str, object] = {}

    def fake_apply(**kwargs):
        seen.update(kwargs)
        return {"ok": True, "steps": []}

    monkeypatch.setattr("app.services.apply.apply_changes", fake_apply)
    out = geo_mod.add_geo_domain("example.com", apply=True)
    assert out["ok"] is True
    assert out["already"] is False
    assert seen.get("probe_health") is False
