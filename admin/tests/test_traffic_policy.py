
from app.traffic.traffic_policy import (
    build_disabled_client_rules,
    build_traffic_rates_script,
    ndpi_policy_lines,
    normalize_blocks,
    normalize_disabled,
    normalize_rate_limits,
)


def test_normalize_blocks_rejects_bad_ip():
    assert normalize_blocks(
        [
            {"vpn_ip": "10.8.1.1; rm -rf /", "protocols": ["bittorrent"]},
            {"vpn_ip": "10.8.1.2", "protocols": ["bittorrent", "nope"]},
        ]
    ) == [{"vpn_ip": "10.8.1.2", "protocols": ["bittorrent"]}]


def test_ndpi_policy_lines_safe_ip_only():
    lines = ndpi_policy_lines([{"vpn_ip": "10.8.1.9", "protocols": ["bittorrent"]}])
    assert lines == [
        "iptables -A TO_NDPI_BLOCK -i awg0 -s 10.8.1.9/32 -m ndpi --bittorrent -j DROP"
    ]


def test_normalize_disabled_dedupes():
    assert normalize_disabled(["10.8.1.1", "10.8.1.1", "bad", "10.8.1.2"]) == ["10.8.1.1", "10.8.1.2"]


def test_build_disabled_client_rules():
    rules = build_disabled_client_rules(["10.8.1.5"])
    assert len(rules) == 1
    assert rules[0]["action"] == "reject"
    assert rules[0]["source_ip_cidr"] == ["10.8.1.5/32"]


def test_normalize_rate_limits():
    assert normalize_rate_limits(
        [
            {"vpn_ip": "10.8.1.2", "download_mbit": 100, "upload_mbit": 0},
            {"vpn_ip": "10.8.1.2", "upload_mbit": 5},
            {"vpn_ip": "bad"},
            {"vpn_ip": "10.8.1.3", "download_mbit": 25},
        ]
    ) == [
        {"vpn_ip": "10.8.1.2", "download_mbit": 100},
        {"vpn_ip": "10.8.1.3", "download_mbit": 25},
    ]


def test_build_traffic_rates_script():
    script = build_traffic_rates_script(
        [{"vpn_ip": "10.8.1.4", "download_mbit": 50, "upload_mbit": 10}]
    )
    assert "match ip dst 10.8.1.4/32" in script
    assert "match ip src 10.8.1.4/32" in script
    assert "rate 50mbit" in script
    assert "rate 10mbit" in script
    cleared = build_traffic_rates_script([])
    assert "shaping cleared" in cleared