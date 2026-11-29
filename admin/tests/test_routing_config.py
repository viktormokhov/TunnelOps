import json
from pathlib import Path

from app.routing import routing_config as rc

EXIT_ALPHA = {
    "id": "alpha",
    "label": "Alpha",
    "outbound": "exit-alpha",
    "interface": "awg-exit-alpha",
}
EXIT_BETA = {
    "id": "beta",
    "label": "Beta",
    "outbound": "exit-beta",
    "interface": "awg-exit-beta",
}


def test_normalize_custom_exit():
    row = rc._normalize_custom_exit(
        {
            "id": "tokyo",
            "label": "Tokyo VPS",
            "outbound": "exit-tokyo",
            "interface": "awg-exit-tokyo",
        }
    )
    assert row is not None
    assert row["id"] == "tokyo"
    assert row["outbound"] == "exit-tokyo"


def test_normalize_custom_exit_rejects_direct_id():
    assert rc._normalize_custom_exit({"id": "direct", "label": "x", "outbound": "exit-direct"}) is None


def test_route_from_outbound():
    routing = {"custom_exits": [EXIT_ALPHA, {"id": "tokyo", "label": "T", "outbound": "exit-tokyo", "interface": "awg-exit-tokyo"}]}
    assert rc.route_from_outbound("exit-alpha", routing) == "alpha"
    assert rc.route_from_outbound("exit-tokyo", routing) == "tokyo"
    assert rc.route_from_outbound("direct", routing) == "direct"


def test_build_admin_rules():
    routing = {
        "default_exit": "alpha",
        "domain_routes": [{"domain": "foo.com", "route": "beta"}],
        "ip_cidr_routes": [
            {"name": "CdnA", "route": "alpha", "cidrs": ["203.0.113.0/24"]},
        ],
        "custom_exits": [EXIT_ALPHA, EXIT_BETA],
    }
    rules = rc.build_admin_rules(routing)
    assert len(rules) == 2
    assert rules[0]["outbound"] == "exit-beta"
    assert "foo.com" in rules[0]["domain"]
    assert rules[1]["outbound"] == "exit-alpha"
    assert "203.0.113.0/24" in rules[1]["ip_cidr"]


def test_used_outbounds_for_routing():
    routing = {
        "default_exit": "alpha",
        "domain_routes": [{"domain": "foo.com", "route": "beta"}],
        "ip_cidr_routes": [{"name": "CdnB", "cidrs": ["198.51.100.0/24"], "route": "alpha"}],
        "custom_exits": [EXIT_ALPHA, EXIT_BETA],
    }
    used = rc.used_outbounds_for_routing(routing)
    assert used == {"exit-alpha", "exit-beta"}

    used_alpha_only = rc.used_outbounds_for_routing(
        {
            "default_exit": "alpha",
            "domain_routes": [],
            "ip_cidr_routes": [],
            "custom_exits": [EXIT_ALPHA],
        }
    )
    assert used_alpha_only == {"exit-alpha"}


def test_restore_persisted_fail_closed_after_exit_switch():
    cfg = {
        "route": {
            "rules": [
                {"action": "sniff", "sniffer": ["tls"]},
                {"rule_set": "geo-blocked", "action": "reject", "method": "default"},
                {"domain_suffix": [".ru"], "action": "route", "outbound": "direct"},
            ]
        }
    }
    routing = {"default_exit": "alpha", "custom_exits": [EXIT_ALPHA]}
    rc.restore_persisted_fail_closed(cfg, routing)
    geo = cfg["route"]["rules"][1]
    assert geo["action"] == "route"
    assert geo["outbound"] == "exit-alpha"
    assert "method" not in geo


def test_fail_closed_cycle_restores_on_reapply():
    routing = {"default_exit": "beta", "custom_exits": [EXIT_BETA]}
    cfg = {
        "route": {
            "rules": [
                {"rule_set": "geo-blocked", "action": "route", "outbound": "exit-beta"},
            ]
        }
    }
    rc.apply_fail_closed(cfg, {"exit-beta"})
    assert cfg["route"]["rules"][0]["action"] == "reject"

    rc.restore_persisted_fail_closed(cfg, routing)
    assert cfg["route"]["rules"][0]["action"] == "route"
    assert cfg["route"]["rules"][0]["outbound"] == "exit-beta"


def test_read_routing_keeps_empty_ip_cidr_when_no_defaults(admin_dir: Path):
    (admin_dir / "routing.json").write_text(
        json.dumps({"default_exit": "alpha", "custom_exits": [EXIT_ALPHA], "domain_routes": []}),
        encoding="utf-8",
    )
    data = rc.read_routing(admin_dir)
    assert data.get("ip_cidr_routes") == []
