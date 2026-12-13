from app.routing.routing_config import build_lan_bypass_rules


def test_lan_bypass_before_all_traffic():
    rules = build_lan_bypass_rules(
        {
            "lans": [
                {
                    "gateway": "10.8.1.10",
                    "cidr": "192.168.8.0/24",
                    "allow": ["10.8.1.1", "10.8.1.2"],
                }
            ]
        }
    )
    assert len(rules) == 2
    assert rules[0]["outbound"] == "direct"
    assert rules[0]["ip_cidr"] == ["192.168.8.0/24"]
    assert rules[0]["source_ip_cidr"] == ["10.8.1.1/32"]
    assert rules[0]["_admin_lan_bypass"] is True
    assert rules[1]["source_ip_cidr"] == ["10.8.1.2/32"]


def test_lan_bypass_legacy_fields():
    rules = build_lan_bypass_rules(
        {"lan_cidr": "10.0.0.0/24", "lan_allow": ["10.8.1.3"]}
    )
    assert len(rules) == 1
    assert rules[0]["ip_cidr"] == ["10.0.0.0/24"]


def test_lan_bypass_empty():
    assert build_lan_bypass_rules({}) == []
    assert build_lan_bypass_rules(None) == []
