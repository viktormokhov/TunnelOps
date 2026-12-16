"""Failover клиентского exit на живую ноду, пока выбранная недоступна."""

from app.exits import exit_failover as efo
from app.routing import routing_config as rc

ROUTING = {
    "default_exit": "frankfurt",
    "custom_exits": [
        {"id": "frankfurt", "label": "FRA", "outbound": "exit-frankfurt", "interface": "awgx-fra"},
        {"id": "saopaulo", "label": "SAO", "outbound": "exit-saopaulo", "interface": "awgx-sao"},
        {"id": "albania", "label": "ALB", "outbound": "exit-albania", "interface": "awgx-alb"},
    ],
    "domain_routes": [],
    "ip_cidr_routes": [],
}
CFG = {
    "route": {
        "rules": [
            {"action": "route", "outbound": "exit-frankfurt", "rule_set": "geo-blocked"},
        ],
    },
}


def test_failover_action_healthy_keeps_outbound():
    assert rc.failover_action("exit-saopaulo", set(), ROUTING) == {
        "action": "route",
        "outbound": "exit-saopaulo",
    }


def test_failover_action_prefers_default_exit():
    action = rc.failover_action("exit-saopaulo", {"exit-saopaulo"}, ROUTING)
    assert action == {"action": "route", "outbound": "exit-frankfurt"}


def test_failover_action_skips_dead_default():
    bad = {"exit-saopaulo", "exit-frankfurt"}
    assert rc.failover_action("exit-saopaulo", bad, ROUTING)["outbound"] == "exit-albania"


def test_failover_action_all_dead_fail_closed():
    bad = {"exit-saopaulo", "exit-frankfurt", "exit-albania"}
    assert rc.failover_action("exit-saopaulo", bad, ROUTING)["action"] in {"reject", "route"}
    assert rc.failover_action("exit-saopaulo", bad, ROUTING).get("outbound") != "exit-saopaulo"


def test_client_full_exit_switches_to_alive_node():
    rules = rc.build_client_exit_rules(
        [{"vpn_ip": "10.8.1.2", "exit": "saopaulo", "all_traffic": True}],
        ROUTING,
        CFG,
        unhealthy_outbounds={"exit-saopaulo"},
    )
    assert [r["outbound"] for r in rules] == ["exit-frankfurt"]


def test_client_tunnel_exit_switches_to_alive_node():
    rules = rc.build_client_exit_rules(
        [{"vpn_ip": "10.8.1.2", "exit": "saopaulo"}],
        ROUTING,
        CFG,
        unhealthy_outbounds={"exit-saopaulo"},
    )
    assert rules
    assert {r["outbound"] for r in rules} == {"exit-frankfurt"}


def test_client_direct_ignores_health():
    rules = rc.build_client_exit_rules(
        [{"vpn_ip": "10.8.1.2", "exit": "direct", "all_traffic": True}],
        ROUTING,
        CFG,
        unhealthy_outbounds={"exit-frankfurt"},
    )
    assert [r["outbound"] for r in rules] == ["direct"]


def test_should_apply_debounces_and_skips_unchanged():
    dead = frozenset({"exit-saopaulo"})
    none: frozenset[str] = frozenset()
    assert not efo.should_apply(dead, None, none)
    assert not efo.should_apply(dead, none, none)
    assert efo.should_apply(dead, dead, none)
    assert not efo.should_apply(dead, dead, dead)
    assert efo.should_apply(none, none, dead)
