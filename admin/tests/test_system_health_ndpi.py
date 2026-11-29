from app.traffic import system_health as sh


def test_ndpi_health_missing_module(monkeypatch):
    monkeypatch.setattr(sh, "_kernel_release", lambda: "7.0.0-44-generic")
    monkeypatch.setattr(sh, "_ndpi_module_loaded", lambda: False)
    monkeypatch.setattr(
        sh,
        "_ndpi_modinfo_via_host",
        lambda: {"vermagic": "", "srcversion": "", "filename": ""},
    )
    monkeypatch.setattr(sh, "_ndpi_protocol_count", lambda: 0)
    monkeypatch.setattr(sh, "_github_latest_tag", lambda _repo: "1.0.0")

    row = sh.ndpi_health()
    assert row["name"] == "xt_ndpi"
    assert row["loaded"] is False
    assert row["status"] == "missing"
    assert row["running"] is False
    assert row["update_available"] is True


def test_ndpi_health_loaded_ok(monkeypatch):
    monkeypatch.setattr(sh, "_kernel_release", lambda: "7.0.0-44-generic")
    monkeypatch.setattr(sh, "_ndpi_module_loaded", lambda: True)
    monkeypatch.setattr(
        sh,
        "_ndpi_modinfo_via_host",
        lambda: {
            "vermagic": "7.0.0-44-generic SMP preempt mod_unload modversions",
            "srcversion": "ABC123",
            "filename": "/lib/modules/7.0.0-44-generic/updates/xt_ndpi.ko",
        },
    )
    monkeypatch.setattr(sh, "_ndpi_protocol_count", lambda: 42)
    monkeypatch.setattr(sh, "_github_latest_tag", lambda _repo: "abc")

    row = sh.ndpi_health()
    assert row["loaded"] is True
    assert row["kernel_ok"] is True
    assert row["running"] is True
    assert row["status"] == "loaded"
    assert row["protocols"] == 42
    assert row["version"] == "7.0.0-44-generic"
    assert row["update_available"] is False
