"""TLS fragment / DPI bypass rules."""

# routing_config before routing_rules — иначе circular import MATCHER_KEYS.
from app.routing import routing_config as _rc  # noqa: F401
from app.routing.dpi_bypass import build_dpi_bypass_rules, normalize_dpi_bypass
from app.routing.routing_rules import build_admin_rules, is_regeneratable_admin_rule


def test_normalize_manual_domains():
    assert normalize_dpi_bypass(
        {"mode": "record", "domains": ["YouTube.com", "https://googlevideo.com/x", ".ytimg.com", "bad domain"]}
    ) == {
        "mode": "record",
        "domains": ["youtube.com", "googlevideo.com", ".ytimg.com"],
        "exit": "",
    }
    assert normalize_dpi_bypass({"mode": "off", "domains": ["youtube.com"]}) == {
        "mode": "off",
        "domains": [],
        "exit": "",
    }
    assert normalize_dpi_bypass(None) == {"mode": "off", "domains": [], "exit": ""}


def test_normalize_legacy_preset_keys():
    out = normalize_dpi_bypass({"youtube": "record"})
    assert out["mode"] == "record"
    assert "youtube.com" in out["domains"]
    assert "googlevideo.com" in out["domains"]


def test_build_dpi_bypass_record():
    rules = build_dpi_bypass_rules(
        {
            "default_exit": "direct",
            "custom_exits": [],
            "dpi_bypass": {"mode": "record", "domains": ["youtube.com", ".googlevideo.com"]},
        }
    )
    assert len(rules) == 1
    opts = rules[0]
    assert opts["action"] == "route-options"
    assert opts["tls_record_fragment"] is True
    assert "tls_fragment" not in opts
    assert "youtube.com" in opts["domain"]
    assert "www.youtube.com" in opts["domain"]
    assert ".youtube.com" in opts["domain_suffix"]
    assert ".googlevideo.com" in opts["domain_suffix"]


def test_build_dpi_bypass_with_exit_route():
    rules = build_dpi_bypass_rules(
        {
            "default_exit": "direct",
            "custom_exits": [{"id": "exit-a", "name": "A"}],
            "dpi_bypass": {
                "mode": "record",
                "exit": "exit-a",
                "domains": ["example.com"],
            },
        }
    )
    assert len(rules) == 2
    assert rules[0]["action"] == "route-options"
    assert rules[1]["action"] == "route"
    assert rules[1]["outbound"].startswith("exit-")


def test_build_dpi_bypass_legacy_youtube():
    rules = build_dpi_bypass_rules({"dpi_bypass": {"youtube": "fragment"}})
    assert rules[0]["tls_record_fragment"] is True
    assert "youtube.com" in rules[0]["domain"]


def test_build_admin_rules_domain_only_dpi_separate():
    routing = {
        "default_exit": "direct",
        "domain_routes": [{"domain": "example.com", "route": "direct"}],
        "ip_cidr_routes": [],
        "custom_exits": [],
        "dpi_bypass": {"mode": "record", "domains": ["youtube.com"]},
    }
    rules = build_admin_rules(routing)
    assert all(r.get("action") != "route-options" for r in rules)
    assert any("example.com" in (r.get("domain") or []) for r in rules)
    dpi = build_dpi_bypass_rules(routing)
    assert dpi[0]["action"] == "route-options"
    assert len(dpi) == 1


def test_dpi_route_options_regeneratable_without_admin_flag():
    rule = {
        "action": "route-options",
        "tls_record_fragment": True,
        "domain_suffix": [".youtube.com"],
    }
    assert is_regeneratable_admin_rule(rule) is True
