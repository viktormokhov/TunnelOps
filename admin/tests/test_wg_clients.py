from app.clients import wg_clients as wgc


CONF = """[Interface]
PrivateKey = serverpriv
Address = 10.8.1.253/32
ListenPort = 995

[Peer]
PublicKey = WGPEER111111111111111111111111111111111=
PresharedKey = psk
AllowedIPs = 10.8.1.10/32
"""


def test_remove_wg_peer():
    updated, ip = wgc._remove_peer(CONF, "WGPEER111111111111111111111111111111111=")
    assert ip == "10.8.1.10"
    assert "WGPEER111111111111111111111111111111111=" not in updated
    assert "ListenPort = 995" in updated


def test_append_wg_peer():
    updated = wgc._append_peer(CONF, "NEWPEER22222222222222222222222222222222=", "psk2", "10.8.1.11")
    assert "NEWPEER22222222222222222222222222222222=" in updated
    assert "10.8.1.11/32" in updated


def test_render_client_config_plain():
    conf = wgc._render_client_config(
        client_ip="10.8.1.10",
        client_private_key="clientpriv",
        server_public_key="serverpub",
        psk="psk",
        endpoint_host="vpn.example.com",
        endpoint_port=995,
        dns_primary="198.51.100.53",
        dns_secondary="198.51.100.54",
    )
    assert "Jc" not in conf
    assert "ListenPort" not in conf
    assert "Endpoint = vpn.example.com:995" in conf
    assert "Address = 10.8.1.10/32" in conf
    assert conf.index("Address") < conf.index("PrivateKey")


def test_render_client_config_requires_ip():
    try:
        wgc._render_client_config(
            client_ip="",
            client_private_key="clientpriv",
            server_public_key="serverpub",
            psk="psk",
            endpoint_host="vpn.example.com",
            endpoint_port=995,
            dns_primary="1.1.1.1",
            dns_secondary="1.1.1.1",
        )
        assert False, "expected ValueError"
    except ValueError:
        pass
