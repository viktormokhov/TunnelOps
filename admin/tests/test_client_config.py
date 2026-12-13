import json

from app.clients import amnezia_clients as ac
from app.clients import client_keys as ck


AWG_CONF = """[Interface]
PrivateKey = serverpriv
Address = 10.8.1.254/32
ListenPort = 997
Jc = 4

[Peer]
PublicKey = CLIENTPUBKEY1111111111111111111111111111111=
PresharedKey = psk
AllowedIPs = 10.8.1.7/32
"""


def test_client_keys_roundtrip(admin_dir):
    ck.save_key(admin_dir, "pubkey=", "privkey=")
    assert ck.get_key(admin_dir, "pubkey=") == "privkey="
    assert ck.delete_key(admin_dir, "pubkey=") is True
    assert ck.get_key(admin_dir, "pubkey=") is None


def test_build_native_config_uses_current_peer_ip(admin_dir, monkeypatch):
    monkeypatch.setattr(ac, "_read_file", lambda path: {
        ac.AWG_CONF: AWG_CONF,
        f"{ac.AWG_DIR}/wireguard_server_public_key.key": "SERVERPUB=\n",
        f"{ac.AWG_DIR}/wireguard_psk.key": "PSK=\n",
    }[path])
    monkeypatch.setattr(ac, "admin_dir", lambda: admin_dir)
    from app.protocols import protocols_config as pc

    pc.write_protocols(
        admin_dir,
        {
            "amnezia": {
                "endpoint_host": "203.0.113.10",
                "listen_port": 997,
                "dns_primary": "198.51.100.53",
                "dns_secondary": "198.51.100.54",
            }
        },
    )

    text = ac.build_native_config(
        "CLIENTPUBKEY1111111111111111111111111111111=",
        client_private_key="CLIENTPRIV=",
    )
    assert "Address = 10.8.1.7/32" in text
    assert "Endpoint = 203.0.113.10:997" in text
    assert "DNS = 198.51.100.53, 198.51.100.54" in text
    assert "PrivateKey = CLIENTPRIV=" in text


def test_get_client_config_requires_stored_key(admin_dir, monkeypatch):
    monkeypatch.setattr(ac, "admin_dir", lambda: admin_dir)
    try:
        ac.get_client_config("missing=")
    except LookupError as exc:
        assert str(exc) == "no_stored_key"
    else:
        raise AssertionError("expected LookupError")


def test_get_client_config_with_stored_key(admin_dir, monkeypatch):
    monkeypatch.setattr(ac, "admin_dir", lambda: admin_dir)
    monkeypatch.setattr(ac, "_read_file", lambda path: {
        ac.AWG_CONF: AWG_CONF,
        f"{ac.AWG_DIR}/wireguard_server_public_key.key": "SERVERPUB=\n",
        f"{ac.AWG_DIR}/wireguard_psk.key": "PSK=\n",
    }[path])
    ck.save_key(admin_dir, "CLIENTPUBKEY1111111111111111111111111111111=", "CLIENTPRIV=")

    result = ac.get_client_config("CLIENTPUBKEY1111111111111111111111111111111=")
    assert result["ok"] is True
    assert result["vpn_ip"] == "10.8.1.7"
    assert result["vpn_link"].startswith("vpn://")
    assert "CLIENTPRIV=" in result["native_config"]


def test_prune_orphan_skips_when_no_live_peers(admin_dir, monkeypatch):
    from app.clients import clients_config as cc

    cc.write_clients(
        admin_dir,
        {
            **cc.DEFAULT_CLIENTS,
            "blocks": [{"vpn_ip": "10.8.1.7", "protocols": ["youtube"]}],
            "disabled": ["10.8.1.7"],
        },
    )
    monkeypatch.setattr(cc, "live_client_vpn_ips", lambda _d: set())
    assert cc.prune_orphan_client_meta(admin_dir) is False
    stored = cc.read_clients_file(admin_dir)
    assert stored["blocks"] == [{"vpn_ip": "10.8.1.7", "protocols": ["youtube"]}]
    assert stored["disabled"] == ["10.8.1.7"]


def test_write_clients_payload_persists_client_meta(admin_dir):
    from app.clients import clients_config as cc

    cc.write_clients_payload(
        admin_dir,
        {
            "client_meta": [
                {"key": "10.8.1.7", "icon": "router"},
                {"key": "10.8.1.8", "icon": "phone"},
            ],
        },
    )
    stored = cc.read_clients_file(admin_dir)
    assert stored["client_meta"] == [
        {"key": "10.8.1.7", "icon": "router"},
        {"key": "10.8.1.8", "icon": "phone"},
    ]


def test_write_clients_payload_drops_invalid_client_meta(admin_dir):
    from app.clients import clients_config as cc

    cc.write_clients_payload(
        admin_dir,
        {
            "client_meta": [
                {"key": "10.8.1.7", "icon": "router"},
                {"key": "", "icon": "router"},
                {"key": "10.8.1.8", "icon": "tv"},
            ],
        },
    )
    stored = cc.read_clients_file(admin_dir)
    assert stored["client_meta"] == [{"key": "10.8.1.7", "icon": "router"}]