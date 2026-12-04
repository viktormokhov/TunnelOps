import json
from pathlib import Path

from app.exits import exit_secrets as es
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc


def test_write_routing_stashes_private_key(tmp_path: Path):
    admin = tmp_path / "admin"
    admin.mkdir()
    body = {
        "default_exit": "alpha",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [
            {
                "id": "alpha",
                "label": "Alpha",
                "outbound": "exit-alpha",
                "interface": "awg-exit-alpha",
                "tunnel": {
                    "endpoint": "203.0.113.20:44870",
                    "peer_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
                    "private_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
                    "address": "10.77.3.2/32",
                },
            }
        ],
    }
    written = rc.write_routing(admin, body)
    tun = written["custom_exits"][0]["tunnel"]
    assert "private_key" not in tun
    assert tun["endpoint"] == "203.0.113.20:44870"
    sec = es.load_secrets(admin, "alpha")
    assert sec["enter_private_key"] == "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="
    on_disk = json.loads((admin / "routing.json").read_text(encoding="utf-8"))
    assert "private_key" not in on_disk["custom_exits"][0]["tunnel"]


def test_sync_hydrates_private_key_from_secrets(tmp_path: Path, monkeypatch):
    admin = tmp_path / "admin"
    admin.mkdir()
    es.save_secrets(
        admin,
        "alpha",
        {
            "enter_private_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
            "exit_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
    )
    written: list[tuple[str, str]] = []
    monkeypatch.setattr(et, "write_conf", lambda iface, content: written.append((iface, content)) or f"{iface}: ok")
    monkeypatch.setattr(et, "patch_start_sh", lambda: "start.sh: ok")
    monkeypatch.setattr(et, "apply_live_tunnels", lambda: "awg tunnels: OK")

    exits = [
        {
            "id": "alpha",
            "interface": "awg-exit-alpha",
            "tunnel": {
                "endpoint": "203.0.113.20:44870",
                "peer_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
                "address": "10.77.3.2/32",
            },
        }
    ]
    steps = et.sync_custom_tunnels(exits, admin_dir=admin, restart_container=False)
    assert any("awg-exit-alpha: ok" == s for s in steps)
    assert written and "PrivateKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=" in written[0][1]
