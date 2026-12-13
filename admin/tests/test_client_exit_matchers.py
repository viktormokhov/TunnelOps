"""client_exit не клонирует явные domain_routes."""

# routing_config before routing_rules — иначе circular import MATCHER_KEYS.
from app.routing import routing_config as _rc  # noqa: F401
from app.routing.routing_rules import extract_tunnel_matchers


def test_extract_tunnel_matchers_skips_domain_routes():
    cfg = {
        "route": {
            "rules": [
                {
                    "rule_set": "geo-blocked",
                    "action": "route",
                    "outbound": "exit-east",
                },
            ],
        },
    }
    routing = {
        "default_exit": "east",
        "custom_exits": [
            {"id": "east", "outbound": "exit-east"},
            {"id": "west", "outbound": "exit-west"},
        ],
        "domain_routes": [{"domain": "example.com", "route": "west"}],
        "ip_cidr_routes": [{"name": "x", "route": "west", "cidrs": ["1.2.3.0/24"]}],
    }
    templates = extract_tunnel_matchers(cfg, routing)
    assert templates == [{"rule_set": "geo-blocked"}]
