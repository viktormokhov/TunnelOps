"""Kill-switch fail_closed on/off."""

from app.routing import routing_config as rc


EXIT = {
    "id": "alpha",
    "label": "Alpha",
    "outbound": "exit-alpha",
    "interface": "awg-exit-alpha",
    "protocol": "awg",
    "transport": "udp",
}


def test_fail_closed_default_true():
    assert rc.fail_closed_enabled({}) is True
    assert rc.fail_closed_enabled({"fail_closed": False}) is False


def test_unhealthy_action_reject_vs_direct():
    assert rc.unhealthy_rule_action(fail_closed=True) == {
        "action": "reject",
        "method": "default",
    }
    assert rc.unhealthy_rule_action(fail_closed=False) == {
        "action": "route",
        "outbound": "direct",
    }


def test_apply_fail_closed_can_leak_to_direct():
    cfg = {
        "route": {
            "rules": [
                {"rule_set": "geo-blocked", "action": "route", "outbound": "exit-alpha"},
            ]
        }
    }
    rc.apply_fail_closed(cfg, {"exit-alpha"}, fail_closed=False)
    rule = cfg["route"]["rules"][0]
    assert rule["action"] == "route"
    assert rule["outbound"] == "direct"


def test_build_admin_rules_respect_fail_closed_off():
    routing = {
        "default_exit": "alpha",
        "fail_closed": False,
        "custom_exits": [EXIT],
        "domain_routes": [{"domain": "example.com", "route": "alpha"}],
        "ip_cidr_routes": [],
    }
    rules = rc.build_admin_rules(routing, unhealthy_outbounds={"exit-alpha"})
    assert rules[0]["action"] == "route"
    assert rules[0]["outbound"] == "direct"


def test_read_routing_from_body_preserves_omit():
    body = {
        "default_exit": "alpha",
        "custom_exits": [EXIT],
        "domain_routes": [],
        "ip_cidr_routes": [],
    }
    # omit → True in from_body; save_routing_settings injects previous
    out = rc.read_routing_from_body(body)
    assert out["fail_closed"] is True
    out2 = rc.read_routing_from_body({**body, "fail_closed": False})
    assert out2["fail_closed"] is False
