import json

from app.clients import clients_config as cc


def test_next_free_vpn_ip_skips_allocated():
    allocated = {"10.8.1.1", "10.8.1.2", "10.8.1.4"}
    assert cc.next_free_vpn_ip(allocated) == "10.8.1.3"


def test_collect_allocated_includes_aliases_and_reserved(admin_dir, monkeypatch):
    (admin_dir / "clients.json").write_text(
        json.dumps({
            "aliases": [{"vpn_ip": "10.8.1.5", "alias": "orphan"}],
            "blocks": [],
            "client_exits": [],
            "rate_limits": [],
            "disabled": [],
            "reserved_ips": [{"vpn_ip": "10.8.1.7", "client_id": "oldkey"}],
        }),
        encoding="utf-8",
    )
    monkeypatch.setattr(cc, "_docker_cat", lambda _path: "AllowedIPs = 10.8.1.1/32\n")
    monkeypatch.setattr(cc, "amnezia_clients", lambda: [{"vpn_ip": "10.8.1.2", "client_id": "x"}])

    allocated = cc.collect_allocated_vpn_ips(admin_dir)
    assert allocated == {
        "10.8.1.0",
        "10.8.1.1",
        "10.8.1.2",
        "10.8.1.5",
        "10.8.1.7",
        "10.8.1.252",
        "10.8.1.253",
        "10.8.1.254",
    }


def test_reserve_vpn_ip_persists(admin_dir):
    cc.reserve_vpn_ip(admin_dir, "10.8.1.9", client_id="abc")
    data = cc.read_clients_file(admin_dir)
    assert data["reserved_ips"] == [
        {"vpn_ip": "10.8.1.9", "client_id": "abc", "reserved_at": data["reserved_ips"][0]["reserved_at"]}
    ]
    cc.reserve_vpn_ip(admin_dir, "10.8.1.9")
    assert len(cc.read_reserved_ips(admin_dir)) == 1