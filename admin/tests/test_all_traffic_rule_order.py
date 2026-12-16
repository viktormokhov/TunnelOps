"""all_traffic должен идти после LAN и раньше geo/DPI domain routes."""

from app.routing import routing_config as rc


def test_full_exit_rule_is_blanket_source_only():
    routing = {
        "default_exit": "albania",
        "custom_exits": [
            {"id": "albania", "label": "Albania", "outbound": "exit-albania", "interface": "awgx-alb"},
        ],
        "domain_routes": [],
        "ip_cidr_routes": [],
    }
    cfg = {
        "route": {
            "rules": [
                {"action": "route", "outbound": "exit-albania", "rule_set": "geo-blocked"},
            ]
        }
    }
    rules = rc.build_client_exit_rules(
        [{"vpn_ip": "10.8.1.1", "exit": "albania", "all_traffic": True}],
        routing,
        cfg,
    )
    assert len(rules) == 1
    assert rules[0]["_admin_client_full_exit"] is True
    assert rules[0]["source_ip_cidr"] == ["10.8.1.1/32"]
    assert rules[0]["outbound"] == "exit-albania"
    assert "rule_set" not in rules[0]
    assert "domain" not in rules[0]


def test_admin_bundle_order_full_exit_before_dpi_route():
    """Имитация порядка из apply_changes."""
    lan = rc.build_lan_bypass_rules(
        {"lans": [{"cidr": "192.168.8.0/24", "allow": ["10.8.1.1"]}]}
    )
    full = [
        {
            "_admin_client_full_exit": True,
            "source_ip_cidr": ["10.8.1.1/32"],
            "action": "route",
            "outbound": "exit-albania",
        }
    ]
    dpi_opts = [{"_admin_dpi": True, "action": "route-options", "domain": ["youtube.com"]}]
    dpi_routes = [
        {
            "_admin_dpi": True,
            "action": "route",
            "outbound": "exit-oracle",
            "domain": ["youtube.com"],
        }
    ]
    geo = [{"action": "route", "outbound": "exit-oracle", "rule_set": "geo-blocked"}]
    bundled = dpi_opts + lan + full + dpi_routes + geo
    idx_lan = next(i for i, r in enumerate(bundled) if r.get("_admin_lan_bypass"))
    idx_full = next(i for i, r in enumerate(bundled) if r.get("_admin_client_full_exit"))
    idx_dpi = next(
        i
        for i, r in enumerate(bundled)
        if r.get("_admin_dpi") and r.get("action") == "route"
    )
    idx_geo = next(i for i, r in enumerate(bundled) if r.get("rule_set") == "geo-blocked")
    assert idx_lan < idx_full < idx_dpi < idx_geo
