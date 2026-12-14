from pathlib import Path

import pytest

from app.traffic import access_policy as ap


def test_normalize_and_persist(tmp_path: Path):
    written = ap.write_policy(
        tmp_path,
        {
            "lan_cidr": "192.168.8.0/24",
            "lan_allow": ["10.8.1.2", "10.8.1.1", "bad"],
            "admin_ips": ["10.8.1.1"],
            "peer_isolation": True,
        },
    )
    assert written["lan_allow"] == ["10.8.1.1", "10.8.1.2"]
    assert written["admin_ips"] == ["10.8.1.1"]
    assert written["lan_cidr"] == "192.168.8.0/24"
    assert len(written["lans"]) == 1
    assert written["lans"][0]["cidr"] == "192.168.8.0/24"
    assert written["lans"][0]["gateway"] == ""
    assert ap.read_policy(tmp_path)["lan_cidr"] == "192.168.8.0/24"


def test_migrate_legacy_to_lans(tmp_path: Path):
    ap.write_policy(
        tmp_path,
        {"lan_cidr": "10.0.0.0/24", "lan_allow": ["10.8.1.1"], "admin_ips": []},
    )
    p = ap.read_policy(tmp_path)
    assert p["lans"] == [{"gateway": "", "cidr": "10.0.0.0/24", "allow": ["10.8.1.1"]}]


def test_set_gateway_lan_and_absorb_orphan(tmp_path: Path):
    ap.write_policy(
        tmp_path,
        {"lan_cidr": "192.168.8.0/24", "lan_allow": ["10.8.1.1"], "admin_ips": []},
    )
    p = ap.set_gateway_lan(tmp_path, "10.8.1.10", "192.168.8.0/24")
    assert len(p["lans"]) == 1
    assert p["lans"][0]["gateway"] == "10.8.1.10"
    assert "10.8.1.1" in p["lans"][0]["allow"]


def test_duplicate_cidr_rejected(tmp_path: Path):
    ap.set_gateway_lan(tmp_path, "10.8.1.10", "192.168.8.0/24")
    with pytest.raises(ValueError):
        ap.set_gateway_lan(tmp_path, "10.8.1.11", "192.168.8.0/24")


def test_set_lan_and_admin_toggles(tmp_path: Path):
    ap.write_policy(tmp_path, dict(ap.DEFAULT_POLICY))
    ap.set_gateway_lan(tmp_path, "10.8.1.10", "192.168.8.0/24")
    p = ap.set_lan_for_client(tmp_path, "10.8.1.3", True, gateway="10.8.1.10")
    assert "10.8.1.3" in p["lan_allow"]
    assert "10.8.1.3" in p["lans"][0]["allow"]
    p = ap.set_admin_for_client(tmp_path, "10.8.1.3", True)
    assert "10.8.1.3" in p["admin_ips"]
    p = ap.set_lan_for_client(tmp_path, "10.8.1.3", False, gateway="10.8.1.10")
    assert "10.8.1.3" not in p["lan_allow"]


def test_lan_allow_independent_gateways(tmp_path: Path):
    ap.set_gateway_lan(tmp_path, "10.8.1.10", "192.168.8.0/24")
    ap.set_gateway_lan(tmp_path, "10.8.1.12", "192.168.88.0/24")
    ap.set_lan_for_client(tmp_path, "10.8.1.1", True, gateway="10.8.1.10")
    p = ap.set_lan_for_client(tmp_path, "10.8.1.1", True, gateway="10.8.1.12")
    by_gw = {x["gateway"]: x["allow"] for x in p["lans"]}
    assert "10.8.1.1" in by_gw["10.8.1.10"]
    assert "10.8.1.1" in by_gw["10.8.1.12"]
    p = ap.set_lan_for_client(tmp_path, "10.8.1.1", False, gateway="10.8.1.12")
    by_gw = {x["gateway"]: x["allow"] for x in p["lans"]}
    assert "10.8.1.1" in by_gw["10.8.1.10"]
    assert "10.8.1.1" not in by_gw["10.8.1.12"]


def test_lan_toggle_requires_gateway(tmp_path: Path):
    ap.set_gateway_lan(tmp_path, "10.8.1.10", "10.1.0.0/24")
    ap.set_gateway_lan(tmp_path, "10.8.1.11", "10.2.0.0/24")
    with pytest.raises(ValueError):
        ap.set_lan_for_client(tmp_path, "10.8.1.3", True)


def test_build_apply_script_contains_chains():
    script = ap.build_apply_script(
        {
            "lans": [
                {"gateway": "10.8.1.10", "cidr": "192.168.8.0/24", "allow": ["10.8.1.1"]},
            ],
            "admin_ips": ["10.8.1.1"],
            "peer_isolation": True,
        },
        iface_by_gateway={"10.8.1.10": "wg-plain"},
    )
    assert "TO_LAN_ACL" in script
    assert "TO_ADMIN_ACL" in script
    assert "TO_PEER_ISO" in script
    assert '-s "$VPN_SUBNET" -d "$GW_HOST" -o "$LAN_IFACE" -j RETURN' in script
    assert "-d 10.8.1.10/32" in script
    assert "10.8.1.1/32" in script
    assert "192.168.8.0/24" in script
    assert "172.30.0.53" in script
    assert "--dport 8088" in script
    assert "-j DROP" in script


def test_build_apply_script_multi_lan():
    script = ap.build_apply_script(
        {
            "lans": [
                {"gateway": "10.8.1.10", "cidr": "192.168.8.0/24", "allow": ["10.8.1.1"]},
                {"gateway": "10.8.1.11", "cidr": "10.20.0.0/24", "allow": ["10.8.1.2"]},
            ],
            "admin_ips": [],
        },
        iface_by_gateway={"10.8.1.10": "wg-plain", "10.8.1.11": "awg0"},
    )
    assert "192.168.8.0/24" in script
    assert "10.20.0.0/24" in script
    assert "-s 10.8.1.1/32 -d 192.168.8.0/24" in script
    assert "-s 10.8.1.1/32 -d 10.8.1.10/32" in script
    assert "-s 10.8.1.2/32 -d 10.20.0.0/24" in script
    assert "-s 10.8.1.2/32 -d 10.8.1.11/32" in script
    assert 'LAN_IFACE="awg0"' in script


def test_empty_admin_ips_bootstrap_open():
    script = ap.build_apply_script({"admin_ips": [], "lans": []}, enable_lan=False)
    assert "bootstrap" in script
    assert 'd "$ADMIN_VIP" -p tcp --dport 8088 -j DROP' not in script
    assert "LAN ACL skipped" in script


def test_nonempty_admin_ips_deny_default():
    script = ap.build_apply_script({"admin_ips": ["10.8.1.1"], "lans": []}, enable_lan=False)
    assert 'd "$ADMIN_VIP" -p tcp --dport 8088 -j DROP' in script
    assert "-s 10.8.1.1/32" in script


def test_lan_skipped_when_disabled():
    script = ap.build_apply_script(
        {
            "lans": [
                {"gateway": "10.8.1.10", "cidr": "192.168.8.0/24", "allow": ["10.8.1.1"]},
            ],
            "admin_ips": ["10.8.1.1"],
        },
        enable_lan=False,
    )
    assert "LAN ACL skipped" in script
    assert "iptables -A TO_LAN_ACL -s 10.8.1.1/32" not in script


def test_patch_peer_allowed_ips():
    conf = (
        "[Interface]\nPrivateKey = x\n\n"
        "[Peer]\nPublicKey = abc\nPresharedKey = p\nAllowedIPs = 10.8.1.10/32\n"
    )
    out, changed = ap.patch_peer_allowed_ips(conf, "10.8.1.10", ["192.168.8.0/24"])
    assert changed
    assert "10.8.1.10/32, 192.168.8.0/24" in out
    stripped, did = ap.strip_managed_lan_cidrs(out, {"192.168.8.0/24"})
    assert did
    assert "AllowedIPs = 10.8.1.10/32" in stripped


def test_apply_gateway_allowed_ips_sets_and_clears():
    conf = (
        "[Interface]\nPrivateKey = x\n\n"
        "[Peer]\nPublicKey = a\nPresharedKey = p\nAllowedIPs = 10.8.1.10/32\n\n"
        "[Peer]\nPublicKey = b\nPresharedKey = p\nAllowedIPs = 10.8.1.11/32, 10.1.0.0/24\n"
    )
    out, changed = ap.apply_gateway_allowed_ips(conf, {"10.8.1.10": "192.168.8.0/24"})
    assert changed
    assert "10.8.1.10/32, 192.168.8.0/24" in out
    assert "AllowedIPs = 10.8.1.11/32\n" in out
    cleared, did = ap.apply_gateway_allowed_ips(out, {})
    assert did
    assert "192.168.8.0/24" not in cleared
