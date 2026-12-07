from app.traffic import geomap as gm


def test_host_to_public_ip_from_endpoint():
    assert gm.host_to_public_ip("113.30.149.77:443") == "113.30.149.77"
    assert gm.host_to_public_ip("10.8.1.1:51820") is None


def test_great_circle_endpoint_host_brackets():
    assert gm._endpoint_host("[2001:db8::1]:443") == "2001:db8::1"


def test_exit_unhealthy_marked_on_map(monkeypatch, tmp_path):
    admin = tmp_path / "admin"
    admin.mkdir()
    monkeypatch.setattr(gm.settings, "sing_box_dir", str(tmp_path))
    monkeypatch.setattr(
        gm.rc,
        "read_routing",
        lambda _a: {
            "default_exit": "sj",
            "custom_exits": [
                {
                    "id": "sj",
                    "label": "SanJose",
                    "interface": "awg-exit-alt",
                    "protocol": "awg",
                    "color": "#ffa200",
                    "tunnel": {"endpoint": "146.235.229.119:4568"},
                }
            ],
            "domain_routes": [],
            "ip_cidr_routes": [],
        },
    )
    monkeypatch.setattr(
        gm.rc,
        "exits_list",
        lambda routing: list(routing.get("custom_exits") or []),
    )
    monkeypatch.setattr(
        gm.et,
        "all_tunnel_statuses",
        lambda ifaces: {
            "awg-exit-alt": {
                "healthy": False,
                "endpoint": "146.235.229.119:4568",
                "handshake_age_sec": 5000,
            }
        },
    )
    monkeypatch.setattr(gm.cc, "list_merged_clients", lambda _a: [])
    monkeypatch.setattr(
        gm.dg,
        "enrich_ips",
        lambda _a, ips: {
            ip: {"lat": 37.3, "lon": -121.9, "country": "US", "country_code": "US"}
            for ip in ips
        },
    )
    monkeypatch.setattr(
        "app.exits.exit_provision_remote.enter_public_ip",
        lambda: "94.250.252.11",
    )

    out = gm.collect_geomap()
    exits = [n for n in out["nodes"] if n["kind"] == "exit"]
    assert len(exits) == 1
    assert exits[0]["healthy"] is False
    assert exits[0]["online"] is False
    assert exits[0]["color"] == "#64748b"
    kinds = {e["kind"] for e in out["edges"] if e["to"] == exits[0]["id"]}
    assert "tunnel-off" in kinds
