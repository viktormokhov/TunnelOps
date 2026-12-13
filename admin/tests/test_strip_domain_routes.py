"""Очистка глобальных domain-route правил при пустом domain_routes."""

from app.routing import routing_config as _rc  # noqa: F401
from app.routing.routing_rules import (
    is_global_domain_route_rule,
    strip_managed_domain_route_rules,
)


def test_is_global_domain_route_rule():
    assert is_global_domain_route_rule(
        {"domain": ["youtube.com"], "action": "route", "outbound": "exit-west"}
    )
    assert not is_global_domain_route_rule(
        {
            "source_ip_cidr": ["10.8.1.1/32"],
            "domain": ["youtube.com"],
            "action": "route",
            "outbound": "exit-west",
        }
    )
    assert not is_global_domain_route_rule(
        {
            "domain": ["youtube.com"],
            "action": "route-options",
            "tls_record_fragment": True,
        }
    )


def test_strip_clears_orphans_when_domain_routes_empty():
    cfg = {
        "route": {
            "rules": [
                {"action": "sniff"},
                {
                    "domain": ["youtube.com", "www.youtube.com"],
                    "domain_suffix": [".youtube.com"],
                    "action": "route",
                    "outbound": "exit-east",
                },
                {
                    "domain": ["youtube.com"],
                    "action": "route-options",
                    "tls_record_fragment": True,
                },
                {
                    "source_ip_cidr": ["10.8.1.9/32"],
                    "domain": ["youtube.com"],
                    "action": "route",
                    "outbound": "exit-west",
                },
            ]
        }
    }
    out = strip_managed_domain_route_rules(cfg, {"domain_routes": []})
    rules = out["route"]["rules"]
    assert len(rules) == 3
    assert rules[0]["action"] == "sniff"
    assert rules[1]["action"] == "route-options"
    assert rules[2]["source_ip_cidr"] == ["10.8.1.9/32"]
