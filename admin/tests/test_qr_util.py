import base64

from app.clients.amnezia_vpn_link_codec import encode_amnezia_qr_chunks, encode_vpn_link
from app.clients.qr_util import amnezia_qr_png_b64


def test_amnezia_qr_png_is_valid_png():
    config = {"hostName": "203.0.113.10", "dns1": "198.51.100.53", "dns2": "198.51.100.54"}
    payload = encode_amnezia_qr_chunks(config)[0]
    assert not payload.startswith("vpn://")
    b64 = amnezia_qr_png_b64(payload)
    raw = base64.b64decode(b64)
    assert raw[:8] == b"\x89PNG\r\n\x1a\n"
    assert len(raw) > 300


def test_amnezia_qr_payload_not_vpn_link():
    link = encode_vpn_link({"hostName": "203.0.113.10", "dns1": "198.51.100.53"})
    payloads = encode_amnezia_qr_chunks(
        {"hostName": "203.0.113.10", "dns1": "198.51.100.53"}
    )
    assert payloads[0] != link
    assert "vpn://" not in payloads[0]