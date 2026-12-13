from pathlib import Path

from app.protocols import protocols_config as pc


def test_defaults_all_disabled(tmp_path: Path):
    data = pc.read_protocols(tmp_path)
    assert data["amnezia"]["enabled"] is False
    assert data["wireguard"]["enabled"] is False
    assert data["vless_reality"]["enabled"] is False
    assert data["amnezia"]["listen_port"] == 997
    assert data["wireguard"]["listen_port"] == 51820
    assert data["amnezia"]["endpoint_host"] == ""
    assert data["wireguard"]["endpoint_host"] == ""


def test_inbound_reads_protocols(tmp_path: Path):
    pc.write_protocols(
        tmp_path,
        {
            "amnezia": {
                "endpoint_host": "203.0.113.10",
                "listen_port": 1194,
                "dns_primary": "10.8.1.252",
                "dns_secondary": "1.1.1.1",
            }
        },
    )
    ib = pc.inbound(tmp_path, "amnezia")
    assert ib["endpoint_host"] == "203.0.113.10"
    assert ib["listen_port"] == 1194
    assert ib["dns_primary"] == "10.8.1.252"


def test_normalize_clamps_invalid_port():
    out = pc.normalize_protocols(
        {
            "amnezia": {"enabled": True, "listen_port": 99999},
            "wireguard": {"listen_port": 0},
        }
    )
    assert out["amnezia"]["listen_port"] == 997
    assert out["wireguard"]["listen_port"] == 51820
    assert out["amnezia"]["enabled"] is True


def test_write_roundtrip(tmp_path: Path):
    written = pc.write_protocols(
        tmp_path,
        {
            "amnezia": {
                "enabled": True,
                "listen_port": 1194,
                "endpoint_host": "vpn.example.com",
            },
            "wireguard": {"enabled": False, "listen_port": 51820},
            "vless_reality": {
                "enabled": True,
                "listen_port": 8443,
                "endpoint_host": "vless.example.com",
                "server_name": "www.example.com",
                "dest": "www.example.com:443",
            },
        },
    )
    assert written["amnezia"]["listen_port"] == 1194
    assert written["amnezia"]["endpoint_host"] == "vpn.example.com"
    assert written["vless_reality"]["enabled"] is True
    assert written["vless_reality"]["listen_port"] == 8443
    assert written["vless_reality"]["endpoint_host"] == "vless.example.com"
    assert written["vless_reality"]["server_name"] == "www.example.com"
    again = pc.read_protocols(tmp_path)
    assert again == written
