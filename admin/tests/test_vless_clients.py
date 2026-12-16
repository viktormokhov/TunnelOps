"""Клиентский VLESS inbound: URI, users, session limit."""

from pathlib import Path

from app.clients import vless_clients as vc
from app.clients import vless_reality_keys as vrs
from app.exits import exit_vless as ev
from app.protocols import protocols_config as pc


def test_vless_protocols_endpoint_host(tmp_path: Path):
    written = pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "listen_port": 8443,
                "endpoint_host": "vpn.example.com",
                "server_name": "www.microsoft.com",
                "dest": "www.microsoft.com:443",
            }
        },
    )
    assert written["vless_reality"]["endpoint_host"] == "vpn.example.com"
    ib = pc.inbound(tmp_path, "vless_reality")
    assert ib["listen_port"] == 8443
    assert ib["endpoint_host"] == "vpn.example.com"
    assert ib["server_name"] == "www.microsoft.com"


def test_ensure_secrets_and_inbound_users(tmp_path: Path):
    sec = vrs.ensure_secrets(tmp_path)
    assert sec["private_key"]
    assert sec["public_key"]
    assert sec["short_id"]
    again = vrs.ensure_secrets(tmp_path)
    assert again["private_key"] == sec["private_key"]

    pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "listen_port": 443,
                "endpoint_host": "203.0.113.10",
                "server_name": "www.cloudflare.com",
                "dest": "www.cloudflare.com:443",
                "short_id": sec["short_id"],
            }
        },
    )
    created = vc.create_client(tmp_path, "phone", allow_share=False)
    assert created["ok"] is True
    assert created["uri"].startswith("vless://")
    assert "pbk=" in created["uri"]
    assert created["vpn_link"] == created["uri"]

    cfg: dict = {"inbounds": [{"type": "tun", "tag": "tun-in"}]}
    synced = vc.sync_vless_inbound(cfg, tmp_path)
    tags = [row.get("tag") for row in synced["inbounds"]]
    assert "tun-in" in tags
    assert "vless-in" in tags
    vless = next(row for row in synced["inbounds"] if row["tag"] == "vless-in")
    assert vless["type"] == "vless"
    assert len(vless["users"]) == 1
    assert vless["users"][0]["name"] == created["client_id"]
    assert vless["users"][0]["uuid"] == created["uuid"]
    assert vless["tls"]["reality"]["enabled"] is True


def test_sync_removes_inbound_when_disabled(tmp_path: Path):
    vrs.ensure_secrets(tmp_path)
    pc.write_protocols(tmp_path, {"vless_reality": {"enabled": False, "listen_port": 443}})
    cfg = {
        "inbounds": [
            {"type": "tun", "tag": "tun-in"},
            {"type": "vless", "tag": "vless-in", "users": []},
        ]
    }
    synced = vc.sync_vless_inbound(cfg, tmp_path)
    assert [row["tag"] for row in synced["inbounds"]] == ["tun-in"]


def test_uri_shape():
    uri = vc.build_share_uri(
        uuid_s="bf000d23-0752-40b4-affe-68f7707a9661",
        host="vpn.example.com",
        port=443,
        public_key="pubKEY",
        short_id="abcd",
        server_name="www.cloudflare.com",
        flow=ev.DEFAULT_FLOW,
        name="phone",
    )
    assert uri.startswith("vless://bf000d23-0752-40b4-affe-68f7707a9661@vpn.example.com:443?")
    assert "security=reality" in uri
    assert "pbk=pubKEY==" in uri
    assert "sid=abcd" in uri
    assert "flow=xtls-rprx-vision" in uri
    assert "packetEncoding=" not in uri
    assert uri.endswith("#phone")


def test_pick_excess_skips_allow_share():
    limits = {"c_aaaaaaaaaaaa": 1, "c_bbbbbbbbbbbb": 0}
    conns = [
        {
            "id": "1",
            "start": "2026-01-01T00:00:01Z",
            "metadata": {
                "inbound": "vless-in",
                "user": "c_aaaaaaaaaaaa",
                "sourceIP": "1.1.1.1",
            },
        },
        {
            "id": "2",
            "start": "2026-01-01T00:00:02Z",
            "metadata": {
                "inbound": "vless-in",
                "user": "c_aaaaaaaaaaaa",
                "sourceIP": "2.2.2.2",
            },
        },
        {
            "id": "3",
            "start": "2026-01-01T00:00:03Z",
            "metadata": {
                "inbound": "vless-in",
                "user": "c_bbbbbbbbbbbb",
                "sourceIP": "3.3.3.3",
            },
        },
        {
            "id": "4",
            "start": "2026-01-01T00:00:04Z",
            "metadata": {
                "inbound": "vless-in",
                "user": "c_bbbbbbbbbbbb",
                "sourceIP": "4.4.4.4",
            },
        },
    ]
    kill = vc.pick_excess_connection_ids(conns, limits)
    assert "1" in kill
    assert "2" not in kill
    assert "3" not in kill
    assert "4" not in kill


def test_reissue_changes_uuid(tmp_path: Path):
    vrs.ensure_secrets(tmp_path)
    pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "endpoint_host": "vpn.example.com",
                "listen_port": 443,
            }
        },
    )
    created = vc.create_client(tmp_path, "pad")
    old = created["uuid"]
    assert created.get("flow") == ev.DEFAULT_FLOW
    again = vc.reissue_client(tmp_path, created["client_id"])
    assert again["uuid"] != old
    assert again["client_id"] == created["client_id"]
    assert again.get("flow") == ev.DEFAULT_FLOW
    assert "flow=xtls-rprx-vision" in (again.get("uri") or "")


def test_vless_policy_rules_use_auth_user_not_source_ip(tmp_path: Path):
    from app.routing.routing_config import is_regeneratable_admin_rule

    vrs.ensure_secrets(tmp_path)
    pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "endpoint_host": "vpn.example.com",
                "listen_port": 443,
            }
        },
    )
    created = vc.create_client(tmp_path, "pad")
    cid = created["client_id"]
    vc.apply_policies_from_payload(
        tmp_path,
        [
            {
                "client_id": cid,
                "enabled": True,
                "site_blocks": ["ads.example.com"],
                "routes": [{"route": "direct", "domains": ["example.com"], "cidrs": []}],
                "exit": "direct",
                "all_traffic": True,
            }
        ],
    )
    clients = vc.read_clients(tmp_path)
    routing = {
        "default_exit": "direct",
        "custom_exits": [],
        "domain_routes": [],
        "ip_cidr_routes": [],
    }
    cfg = {
        "inbounds": [],
        "outbounds": [{"type": "direct", "tag": "direct"}],
        "route": {"rules": [{"action": "sniff"}], "final": "direct"},
    }
    rules = vc.build_policy_rules(clients, routing, cfg)
    assert rules
    assert all(r.get("auth_user") == [cid] for r in rules)
    assert all("source_ip_cidr" not in r for r in rules)
    assert any(r.get("_admin_site_block") for r in rules)
    assert is_regeneratable_admin_rule({"auth_user": [cid], "action": "reject"})
    assert is_regeneratable_admin_rule({"source_ip_cidr": ["10.8.0.2/32"], "action": "reject"})

    vc.apply_policies_from_payload(tmp_path, [{"client_id": cid, "enabled": False}])
    disabled_rules = vc.build_policy_rules(vc.read_clients(tmp_path), routing, cfg)
    assert any(r.get("_admin_disabled") and r.get("auth_user") == [cid] for r in disabled_rules)


def test_vless_geo_tunnel_uses_auth_user_and_geo_blocked(tmp_path: Path):
    vrs.ensure_secrets(tmp_path)
    pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "endpoint_host": "vpn.example.com",
                "listen_port": 443,
            }
        },
    )
    created = vc.create_client(tmp_path, "geo")
    cid = created["client_id"]
    vc.apply_policies_from_payload(
        tmp_path,
        [
            {
                "client_id": cid,
                "enabled": True,
                "exit": "exit-alpha",
                "all_traffic": False,
            }
        ],
    )
    clients = vc.read_clients(tmp_path)
    routing = {
        "default_exit": "direct",
        "custom_exits": [{"id": "exit-alpha", "outbound": "exit-alpha"}],
        "domain_routes": [],
        "ip_cidr_routes": [],
    }
    cfg = {
        "inbounds": [],
        "outbounds": [
            {"type": "direct", "tag": "direct"},
            {"type": "wireguard", "tag": "exit-alpha"},
        ],
        "route": {"rules": [{"action": "sniff"}], "final": "direct"},
    }
    rules = vc.build_policy_rules(clients, routing, cfg)
    tunnel = [r for r in rules if r.get("_admin_vless_tunnel")]
    assert tunnel
    assert all(r.get("auth_user") == [cid] for r in tunnel)
    assert any(r.get("rule_set") == "geo-blocked" for r in tunnel)
    assert all(r.get("outbound") == "exit-alpha" for r in tunnel)
    assert all("source_ip_cidr" not in r for r in tunnel)
