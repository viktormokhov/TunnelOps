import json

from app.clients import clients_table_sync as cts


CONF = """[Interface]
PrivateKey = x
Address = 10.8.1.1/24
ListenPort = 997

[Peer]
PublicKey = ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32

[Peer]
PublicKey = BOBKEY1234567890ABCDEFGHIJKLMNOPQRSTUVWXY=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32
"""


def _table():
    return [
        {
            "clientId": "ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=",
            "userData": {
                "clientName": "Alice",
                "allowedIps": "(none)",
            },
        },
        {
            "clientId": "BOBKEY1234567890ABCDEFGHIJKLMNOPQRSTUVWXY=",
            "userData": {
                "clientName": "Bob",
            },
        },
        {
            "clientId": "CHARLIEKEY1234567890ABCDEFGHIJKLMNOPQRST=",
            "userData": {
                "clientName": "Charlie",
                "allowedIps": "10.8.1.1/32",
            },
        },
    ]


def test_compute_sync_fixes_duplicate_and_table():
    table = _table()
    conf = CONF + """
[Peer]
PublicKey = CHARLIEKEY1234567890ABCDEFGHIJKLMNOPQRST=
PresharedKey = psk
AllowedIPs = 10.8.1.1/32
"""
    result = cts.compute_sync(conf, table)

    assert result.changed
    assert len(result.changes) == 1
    assert result.changes[0].old_ip == "10.8.1.4"
    assert result.changes[0].new_ip == "10.8.1.2"
    assert "Alice" in result.table_updates
    assert "Bob" in result.table_updates

    alice = next(r for r in result.table if r["userData"]["clientName"] == "Alice")
    bob = next(r for r in result.table if r["userData"]["clientName"] == "Bob")
    assert alice["userData"]["allowedIps"] == "10.8.1.4/32"
    assert bob["userData"]["allowedIps"] == "10.8.1.2/32"
    assert "10.8.1.2/32" in result.conf
    assert result.conf.count("10.8.1.4/32") == 1


def test_compute_sync_table_only_when_conf_ok():
    table = [
        {
            "clientId": "ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=",
            "userData": {"clientName": "Alice", "allowedIps": "(none)"},
        }
    ]
    conf = """[Interface]
PrivateKey = x

[Peer]
PublicKey = ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32
"""
    result = cts.compute_sync(conf, table)
    assert not result.changes
    assert result.table_updates == ["Alice"]
    assert result.table[0]["userData"]["allowedIps"] == "10.8.1.4/32"


def test_compute_sync_no_changes_when_aligned():
    table = [
        {
            "clientId": "ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=",
            "userData": {"clientName": "Alice", "allowedIps": "10.8.1.4/32"},
        }
    ]
    conf = """[Peer]
PublicKey = ALICEKEY1234567890ABCDEFGHIJKLMNOPQRSTUV0=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32
"""
    result = cts.compute_sync(conf, table)
    assert not result.changed


def test_format_sync_report():
    result = cts.SyncResult(conf="", table=[], changes=[], table_updates=["Alice"])
    assert "Alice" in cts.format_sync_report(result)