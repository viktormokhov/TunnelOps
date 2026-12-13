from app.clients import amnezia_clients as ac
from app.clients import client_keys as ck


CONF_TWO_PEERS = """[Interface]
ListenPort = 997

[Peer]
PublicKey = KEEP111111111111111111111111111111111=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32

[Peer]
PublicKey = DELETE222222222222222222222222222222=
PresharedKey = psk
AllowedIPs = 10.8.1.7/32
"""

TABLE = [
    {
        "clientId": "KEEP111111111111111111111111111111111=",
        "userData": {"clientName": "Alice", "allowedIps": "10.8.1.4/32"},
    },
    {
        "clientId": "DELETE222222222222222222222222222222=",
        "userData": {"clientName": "Bob", "allowedIps": "10.8.1.7/32"},
    },
]


def test_delete_client_removes_peer_and_table_row(admin_dir, monkeypatch):
    writes: dict[str, str] = {}

    def fake_read(path):
        if path == ac.CLIENTS_TABLE:
            import json
            return json.dumps(TABLE)
        if path == ac.AWG_CONF:
            return CONF_TWO_PEERS
        raise FileNotFoundError(path)

    def fake_write(path, content, mode=0o644):
        writes[path] = content

    monkeypatch.setattr(ac, "admin_dir", lambda: admin_dir)
    monkeypatch.setattr(ac, "_read_file", fake_read)
    monkeypatch.setattr(ac, "_write_file", fake_write)
    monkeypatch.setattr(ac, "_syncconf", lambda: None)
    ck.save_key(admin_dir, "DELETE222222222222222222222222222222=", "privkey=")

    result = ac.delete_client("DELETE222222222222222222222222222222=")

    assert result["ok"] is True
    assert result["vpn_ip"] == "10.8.1.7"
    assert result["peer_removed"] is True
    assert "DELETE222222222222222222222222222222=" not in writes[ac.AWG_CONF]
    assert "KEEP111111111111111111111111111111111=" in writes[ac.AWG_CONF]
    import json
    table = json.loads(writes[ac.CLIENTS_TABLE])
    assert len(table) == 1
    assert table[0]["clientId"].startswith("KEEP")
    assert ck.get_key(admin_dir, "DELETE222222222222222222222222222222=") is None


def test_delete_client_idempotent_when_peer_already_gone(admin_dir, monkeypatch):
    conf_only_keep = """[Interface]
ListenPort = 997

[Peer]
PublicKey = KEEP111111111111111111111111111111111=
PresharedKey = psk
AllowedIPs = 10.8.1.4/32
"""
    writes: dict[str, str] = {}

    def fake_read(path):
        if path == ac.CLIENTS_TABLE:
            import json
            return json.dumps(TABLE)
        if path == ac.AWG_CONF:
            return conf_only_keep
        raise FileNotFoundError(path)

    monkeypatch.setattr(ac, "admin_dir", lambda: admin_dir)
    monkeypatch.setattr(ac, "_read_file", fake_read)
    monkeypatch.setattr(ac, "_write_file", lambda path, content, mode=0o644: writes.__setitem__(path, content))
    monkeypatch.setattr(ac, "_syncconf", lambda: None)

    result = ac.delete_client("DELETE222222222222222222222222222222=")
    assert result["ok"] is True
    assert result["peer_removed"] is False
    assert result["clients_table_removed"] is True
    assert ac.CLIENTS_TABLE in writes