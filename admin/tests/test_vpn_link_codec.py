import json

from app.clients import amnezia_clients as ac
from app.clients.amnezia_vpn_link_codec import (
    decode_amnezia_qr_chunks,
    decode_vpn_link,
    encode_amnezia_qr_chunks,
    encode_vpn_link,
)


def test_encode_uses_compact_json():
    payload = {"dns1": "198.51.100.53", "hostName": "203.0.113.10"}
    link = encode_vpn_link(payload)
    assert "\n" not in link
    assert decode_vpn_link(link)["hostName"] == "203.0.113.10"


def test_amnezia_qr_chunk_roundtrip():
    payload = {
        "dns1": "198.51.100.53",
        "dns2": "198.51.100.54",
        "hostName": "203.0.113.10",
        "containers": [{"container": "amnezia-awg", "awg": {"port": 997}}],
        "defaultContainer": "amnezia-awg",
        "description": "AmneziaWG",
    }
    chunks = encode_amnezia_qr_chunks(payload)
    assert len(chunks) >= 1
    decoded = decode_amnezia_qr_chunks(chunks)
    assert decoded["hostName"] == "203.0.113.10"


def test_encode_decode_roundtrip():
    payload = {
        "dns1": "198.51.100.53",
        "dns2": "198.51.100.54",
        "hostName": "203.0.113.10",
        "containers": [{"container": "amnezia-awg", "awg": {"port": 997}}],
        "defaultContainer": "amnezia-awg",
        "description": "AmneziaWG",
    }
    link = encode_vpn_link(payload)
    assert link.startswith("vpn://")
    decoded = decode_vpn_link(link)
    assert decoded["hostName"] == "203.0.113.10"
    assert decoded["dns1"] == "198.51.100.53"


def test_build_vpn_link_includes_commented_i1_template(monkeypatch):
    conf = """[Interface]
Jc = 4
S3 = 19
S4 = 6
H1 = 100-200
# I1 = <r 2><b 0xdeadbeef>
"""
    iface = ac._parse_interface(conf)
    link = ac.build_vpn_link(
        client_ip="10.8.1.7",
        client_private_key="CLIENTPRIV=",
        client_public_key="CLIENTPUB=",
        server_public_key="SERVERPUB=",
        psk="PSK=",
        iface_params=iface["params"],
        endpoint_host="203.0.113.10",
        endpoint_port=997,
        dns_primary="198.51.100.53",
        dns_secondary="198.51.100.54",
    )
    last = json.loads(decode_vpn_link(link)["containers"][0]["awg"]["last_config"])
    assert "I1 = <r 2><b 0xdeadbeef>" in last["config"]
    assert "Jc = 4" in last["config"]


def test_build_vpn_link_structure(monkeypatch):
    link = ac.build_vpn_link(
        client_ip="10.8.1.7",
        client_private_key="CLIENTPRIV=",
        client_public_key="CLIENTPUB=",
        server_public_key="SERVERPUB=",
        psk="PSK=",
        iface_params={
            "Jc": "4",
            "Jmin": "10",
            "Jmax": "50",
            "S1": "46",
            "S2": "139",
            "S3": "19",
            "S4": "6",
            "H1": "1000000000-1000000100",
        },
        endpoint_host="203.0.113.10",
        endpoint_port=997,
        dns_primary="198.51.100.53",
        dns_secondary="198.51.100.54",
    )
    assert link.startswith("vpn://")

    top = decode_vpn_link(link)
    assert top["hostName"] == "203.0.113.10"
    assert top["dns1"] == "198.51.100.53"
    assert top["defaultContainer"] == "amnezia-awg"

    awg = top["containers"][0]["awg"]
    assert awg["isThirdPartyConfig"] is True
    assert awg["protocol_version"] == "2"
    assert awg["port"] == "997"
    assert awg["subnet_address"] == "10.8.1.0"
    assert awg["S3"] == "19"
    last = json.loads(awg["last_config"])
    assert last["client_priv_key"] == "CLIENTPRIV="
    assert last["client_pub_key"] == "CLIENTPUB="
    assert last["server_pub_key"] == "SERVERPUB="
    assert last["psk_key"] == "PSK="
    assert last["allowed_ips"] == ["0.0.0.0/0", "::/0"]
    assert last["persistent_keep_alive"] == "25"
    assert last["hostName"] == "203.0.113.10"
    assert "$PRIMARY_DNS" in last["config"]
    assert "10.8.1.7/32" in last["config"]
    assert "MTU = 1376" not in last["config"]
    assert last["mtu"] == "1376"
    assert "S3 = 19" in last["config"]
    assert "S4 = 6" in last["config"]
    assert last["port"] == 997
    cfg = last["config"]
    assert cfg.index("Address") < cfg.index("DNS") < cfg.index("PrivateKey") < cfg.index("Jc")