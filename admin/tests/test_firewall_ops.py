"""Валидация и парсинг firewall helpers (без живого ufw)."""

import pytest

from app import firewall_ufw as fw


def test_validate_port_single_and_range():
    assert fw.validate_port("443") == "443"
    assert fw.validate_port("8000:8010") == "8000:8010"
    with pytest.raises(ValueError):
        fw.validate_port("0")
    with pytest.raises(ValueError):
        fw.validate_port("65536")
    with pytest.raises(ValueError):
        fw.validate_port("8010:8000")
    with pytest.raises(ValueError):
        fw.validate_port("22;rm")


def test_validate_proto_action_cidr_comment():
    assert fw.validate_proto("TCP") == "tcp"
    assert fw.validate_action("Deny") == "deny"
    assert fw.validate_cidr("") == ""
    assert fw.validate_cidr("any") == ""
    assert fw.validate_cidr("10.8.1.0/24") == "10.8.1.0/24"
    assert fw.validate_comment("tunnelops-vless") == "tunnelops-vless"
    with pytest.raises(ValueError):
        fw.validate_proto("icmp")
    with pytest.raises(ValueError):
        fw.validate_cidr("10.0.0.0/99")
    with pytest.raises(ValueError):
        fw.validate_comment("bad;rm -rf")
    with pytest.raises(ValueError):
        fw.validate_rule_num(0)


def test_parse_status_text_numbered():
    text = """Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 22/tcp                     ALLOW IN    Anywhere
[ 2] 443/tcp                    ALLOW IN    10.0.0.0/8                 # web
[ 3] 51820/udp (v6)             ALLOW IN    Anywhere (v6)
"""
    data = fw.parse_status_text(text)
    assert data["enabled"] is True
    assert len(data["rules"]) == 3
    assert data["rules"][0] == {
        "num": 1,
        "to": "22/tcp",
        "action": "ALLOW IN",
        "from": "Anywhere",
        "comment": "",
    }
    assert data["rules"][1]["comment"] == "web"
    assert data["rules"][1]["from"] == "10.0.0.0/8"
    assert data["rules"][2]["to"] == "51820/udp (v6)"


def test_parse_status_inactive():
    data = fw.parse_status_text("Status: inactive\n")
    assert data["enabled"] is False
    assert data["rules"] == []
