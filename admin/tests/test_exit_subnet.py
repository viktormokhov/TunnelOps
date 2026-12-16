"""Линк /30 и опциональная внутренняя сеть на exit."""

import pytest

from app.exits import exit_provision as ep
from app.exits import exit_provision_remote as epr
from app.exits import exit_subnet as esub


def test_addresses_are_slash30():
    assert esub.exit_address(3) == "10.77.3.1/30"
    assert esub.enter_address(3) == "10.77.3.2/30"
    assert esub.enter_peer_ip(3) == "10.77.3.2/32"


def test_peer_allowed_ips_optional_internal():
    assert esub.peer_allowed_ips(4) == "10.77.4.2/32"
    assert esub.peer_allowed_ips(4, "10.8.1.0/24") == "10.77.4.2/32, 10.8.1.0/24"


def test_normalize_internal_subnet_rejects_bad():
    with pytest.raises(ValueError):
        esub.normalize_internal_subnet("not-a-cidr")


def test_exit_start_script_route_optional():
    plain = epr.exit_start_script()
    assert "ip route replace" not in plain
    routed = epr.exit_start_script(internal_subnet="10.8.1.0/24")
    assert "ip route replace 10.8.1.0/24 dev awg-exit" in routed


def test_remote_teardown_cleans_host_awg_exit():
    script = epr.remote_teardown_script("stockholm", 47011, enter_ip="203.0.113.10")
    assert "ip link del awg-exit" in script
    assert "ufw route delete allow in on awg-exit" in script
    assert "iptables -D FORWARD -i awg-exit" in script
    assert "rm -rf /opt/tunnel-ops/exit/stockholm" in script
    assert "ufw delete allow from 203.0.113.10 to any port 47011 proto udp" in script
    assert "docker rm -f exit-stockholm" in script


def test_remote_configure_revives_sibling_amnezia():
    src = open(epr.__file__, encoding="utf-8").read()
    assert "reviving sibling amnezia-awg2" in src
    assert "docker restart amnezia-awg2" in src


def test_validate_provision_default_no_internal():
    data = ep.validate_provision_body(
        {
            "id": "stk",
            "os": "ubuntu",
            "protocol": "awg",
            "ssh_host": "203.0.113.50",
            "auth_mode": "password",
            "ssh_password": "secret",
        }
    )
    assert data["route_internal"] is False
    assert data["internal_subnet"] == ""


def test_validate_provision_route_internal():
    data = ep.validate_provision_body(
        {
            "id": "stk2",
            "os": "ubuntu",
            "protocol": "wireguard",
            "ssh_host": "203.0.113.51",
            "auth_mode": "password",
            "ssh_password": "secret",
            "route_internal": True,
            "internal_subnet": "10.8.1.0/24",
        }
    )
    assert data["route_internal"] is True
    assert data["internal_subnet"] == "10.8.1.0/24"
