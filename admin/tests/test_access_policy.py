from pathlib import Path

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
    assert ap.read_policy(tmp_path)["lan_cidr"] == "192.168.8.0/24"


def test_set_lan_and_admin_toggles(tmp_path: Path):
    ap.write_policy(tmp_path, dict(ap.DEFAULT_POLICY))
    p = ap.set_lan_for_client(tmp_path, "10.8.1.3", True)
    assert "10.8.1.3" in p["lan_allow"]
    p = ap.set_admin_for_client(tmp_path, "10.8.1.3", True)
    assert "10.8.1.3" in p["admin_ips"]
    p = ap.set_lan_for_client(tmp_path, "10.8.1.3", False)
    assert "10.8.1.3" not in p["lan_allow"]


def test_build_apply_script_contains_chains():
    script = ap.build_apply_script(
        {
            "lan_cidr": "192.168.8.0/24",
            "lan_allow": ["10.8.1.1"],
            "admin_ips": ["10.8.1.1"],
            "peer_isolation": True,
        }
    )
    assert "TO_LAN_ACL" in script
    assert "TO_ADMIN_ACL" in script
    assert "TO_PEER_ISO" in script
    assert "10.8.1.1/32" in script
    assert "172.30.0.53" in script
    assert "--dport 8088" in script
    assert "-j DROP" in script


def test_empty_admin_ips_bootstrap_open():
    script = ap.build_apply_script({"admin_ips": [], "lan_allow": []}, enable_lan=False)
    assert "bootstrap" in script
    assert 'd "$ADMIN_VIP" -p tcp --dport 8088 -j DROP' not in script
    assert "LAN ACL skipped" in script


def test_nonempty_admin_ips_deny_default():
    script = ap.build_apply_script({"admin_ips": ["10.8.1.1"], "lan_allow": []}, enable_lan=False)
    assert 'd "$ADMIN_VIP" -p tcp --dport 8088 -j DROP' in script
    assert "-s 10.8.1.1/32" in script


def test_lan_skipped_when_disabled():
    script = ap.build_apply_script(
        {"lan_cidr": "192.168.8.0/24", "lan_allow": ["10.8.1.1"], "admin_ips": ["10.8.1.1"]},
        enable_lan=False,
    )
    assert "LAN ACL skipped" in script
    assert "iptables -A TO_LAN_ACL -s 10.8.1.1/32" not in script
