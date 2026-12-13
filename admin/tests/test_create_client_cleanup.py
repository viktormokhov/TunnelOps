from app.clients import amnezia_clients as ac


CONF = """[Interface]
PrivateKey = serverpriv
ListenPort = 997

[Peer]
PublicKey = KNOWN111111111111111111111111111111111=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32

[Peer]
PublicKey = ORPHAN22222222222222222222222222222222=
PresharedKey = psk
AllowedIPs = 10.8.1.7/32
"""


def test_purge_orphan_peers_removes_unknown_pubkey():
    updated, removed = ac._purge_orphan_peers(
        CONF,
        {"KNOWN111111111111111111111111111111111="},
    )
    assert "ORPHAN22222222222222222222222222222222=" in removed
    assert "KNOWN111111111111111111111111111111111=" in updated
    assert "ORPHAN22222222222222222222222222222222=" not in updated


def test_purge_orphan_peers_noop_when_all_known():
    known = {
        "KNOWN111111111111111111111111111111111=",
        "ORPHAN22222222222222222222222222222222=",
    }
    updated, removed = ac._purge_orphan_peers(CONF, known)
    assert removed == []
    assert updated == CONF