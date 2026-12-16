"""Presence VLESS: Clash user или host TCP peers."""

from pathlib import Path

from app.clients import vless_clients as vc
from app.clients import vless_presence as vp
from app.clients import vless_reality_keys as vrs
from app.protocols import protocols_config as pc


def _seed_client(tmp_path: Path) -> str:
    vrs.ensure_secrets(tmp_path)
    pc.write_protocols(
        tmp_path,
        {
            "vless_reality": {
                "enabled": True,
                "listen_port": 8443,
                "endpoint_host": "203.0.113.10",
                "server_name": "www.cloudflare.com",
                "dest": "www.cloudflare.com:443",
            }
        },
    )
    created = vc.create_client(tmp_path, "phone", allow_share=False)
    return str(created["client_id"])


def test_presence_ignores_tcp_only_uses_clash_user(tmp_path: Path, monkeypatch):
    cid = _seed_client(tmp_path)
    # Старый sticky last-seen от ложного TCP не должен стать online без сигнала.
    vp._save_last_seen(
        tmp_path,
        {cid: {"real_ip": "203.0.113.50", "latest_handshake_unix": 1_700_000_000}},
    )
    monkeypatch.setattr(vp, "_LIVE_AT", 0.0)
    monkeypatch.setattr(vp, "_LIVE_MAP", {})
    monkeypatch.setattr(
        "app.clients.vless_session_watch.fetch_connections",
        lambda: [],
    )
    monkeypatch.setattr(vp, "_peers_from_host", lambda _port: [])
    offline = vp.live_presence_map(tmp_path)
    assert offline[cid]["online"] is False
    assert offline[cid]["real_ip"] == "203.0.113.50"

    monkeypatch.setattr(vp, "_LIVE_AT", 0.0)
    monkeypatch.setattr(vp, "_LIVE_MAP", {})
    monkeypatch.setattr(
        "app.clients.vless_session_watch.fetch_connections",
        lambda: [
            {
                "id": "conn-1",
                "metadata": {
                    "inbound": "vless-in",
                    "user": cid,
                    "sourceIP": "198.51.100.9",
                },
            }
        ],
    )
    online = vp.live_presence_map(tmp_path)
    assert online[cid]["online"] is True
    assert online[cid]["real_ip"] == "198.51.100.9"
    assert online[cid]["handshake_age_sec"] == 0


def test_presence_host_peers_single_client(tmp_path: Path, monkeypatch):
    cid = _seed_client(tmp_path)
    monkeypatch.setattr(vp, "_LIVE_AT", 0.0)
    monkeypatch.setattr(vp, "_LIVE_MAP", {})
    monkeypatch.setattr(
        "app.clients.vless_session_watch.fetch_connections",
        lambda: [],
    )
    monkeypatch.setattr(vp, "_peers_from_host", lambda _port: ["198.51.100.20"])
    online = vp.live_presence_map(tmp_path)
    assert online[cid]["online"] is True
    assert online[cid]["real_ip"] == "198.51.100.20"
    assert online[cid]["handshake_age_sec"] == 0
