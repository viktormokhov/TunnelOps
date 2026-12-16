import json

from app.exits import exit_provision as ep
from app.exits import exit_vless as ev
from app.routing import routing_config as rc


def test_generate_reality_keypair_shape():
    kp = ev.generate_reality_keypair()
    assert kp["private_key"]
    assert kp["public_key"]
    assert "=" not in kp["private_key"]
    assert "=" not in kp["public_key"]


def test_render_remote_config_includes_reality():
    conf = ev.render_remote_config(
        listen_port=443,
        uuid_s="bf000d23-0752-40b4-affe-68f7707a9661",
        private_key="priv",
        short_id="0123456789abcdef",
        server_name="www.cloudflare.com",
        dest="www.cloudflare.com:443",
    )
    inbound = conf["inbounds"][0]
    assert inbound["type"] == "vless"
    assert inbound["listen_port"] == 443
    assert inbound["users"][0]["flow"] == "xtls-rprx-vision"
    reality = inbound["tls"]["reality"]
    assert reality["enabled"] is True
    assert reality["private_key"] == "priv"
    assert reality["short_id"] == ["0123456789abcdef"]
    assert reality["handshake"]["server"] == "www.cloudflare.com"
    assert reality["handshake"]["server_port"] == 443


def test_validate_provision_body_vless_defaults(tmp_path=None):
    body = {
        "id": "east",
        "label": "East",
        "os": "ubuntu",
        "protocol": "vless-reality",
        "ssh_host": "203.0.113.10",
        "ssh_port": 22,
        "ssh_user": "root",
        "auth_mode": "password",
        "ssh_password": "secret",
        "server_name": "www.microsoft.com",
    }
    data = ep.validate_provision_body(body)
    assert data["protocol"] == "vless-reality"
    assert data["transport"] == "tcp"
    assert data["listen_port"] == 443
    assert data["server_name"] == "www.microsoft.com"
    assert data["dest"] == "www.microsoft.com:443"
    assert data["obfuscation"] == {}


def test_validate_provision_body_awg_generates_obfuscation():
    from app.exits import exit_tunnel as et

    body = {
        "id": "west",
        "os": "ubuntu",
        "protocol": "awg",
        "ssh_host": "203.0.113.20",
        "auth_mode": "password",
        "ssh_password": "secret",
    }
    data = ep.validate_provision_body(body)
    assert data["protocol"] == "awg"
    assert data["awg_dataplane"] == "userspace"
    et.require_awg_obfuscation(data["obfuscation"])
    assert "HeaderProtectionKey" in data["obfuscation"]


def test_validate_provision_body_awg_kernel_dataplane():
    body = {
        "id": "east",
        "os": "ubuntu",
        "protocol": "awg",
        "ssh_host": "203.0.113.40",
        "auth_mode": "password",
        "ssh_password": "secret",
        "awg_dataplane": "kernel",
    }
    data = ep.validate_provision_body(body)
    assert data["awg_dataplane"] == "kernel"


def test_provision_step_defs_awg_includes_dataplane():
    steps = [sid for sid, _ in ep.provision_step_defs(__import__("pathlib").Path("/tmp"), "awg")]
    assert "awg_dataplane" in steps
    steps_wg = [sid for sid, _ in ep.provision_step_defs(__import__("pathlib").Path("/tmp"), "wireguard")]
    assert "awg_dataplane" not in steps_wg


def test_validate_provision_body_awg_keeps_ui_obfuscation():
    from app.exits import exit_tunnel as et

    custom = et.generate_obfuscation(with_hpk=True)
    custom["Jc"] = "8"
    body = {
        "id": "south",
        "os": "ubuntu",
        "protocol": "awg",
        "ssh_host": "203.0.113.30",
        "auth_mode": "password",
        "ssh_password": "secret",
        "obfuscation": custom,
    }
    data = ep.validate_provision_body(body)
    assert data["obfuscation"]["Jc"] == "8"
    assert data["obfuscation"]["HeaderProtectionKey"] == custom["HeaderProtectionKey"]


def test_validate_provision_body_vless_custom_dest():
    body = {
        "id": "north",
        "os": "ubuntu",
        "protocol": "vless-reality",
        "ssh_host": "exit.example.com",
        "auth_mode": "password",
        "ssh_password": "x",
        "listen_port": 8443,
        "server_name": "www.google.com",
        "dest": "www.google.com:8443",
    }
    data = ep.validate_provision_body(body)
    assert data["listen_port"] == 8443
    assert data["dest"] == "www.google.com:8443"


def test_normalize_custom_exit_vless_persists_protocol():
    row = {
        "id": "west",
        "label": "West",
        "outbound": "exit-west",
        "interface": "",
        "protocol": "vless-reality",
        "transport": "tcp",
        "tunnel": {
            "endpoint": "203.0.113.10:443",
            "uuid": "bf000d23-0752-40b4-affe-68f7707a9661",
            "public_key": "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0",
            "short_id": "abcd",
            "server_name": "www.cloudflare.com",
            "dest": "www.cloudflare.com:443",
            "flow": "xtls-rprx-vision",
        },
    }
    normalized = rc._normalize_custom_exit(row)
    assert normalized is not None
    assert normalized["protocol"] == "vless-reality"
    assert normalized["interface"] == ""
    assert normalized["tunnel"]["uuid"].startswith("bf000d23")


def test_sync_outbounds_builds_vless(tmp_path, monkeypatch):
    admin = tmp_path / "admin"
    admin.mkdir()
    (admin / "secrets" / "exits").mkdir(parents=True)
    routing = {
        "default_exit": "west",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [
            {
                "id": "west",
                "label": "West",
                "outbound": "exit-west",
                "interface": "",
                "protocol": "vless-reality",
                "transport": "tcp",
                "tunnel": {
                    "endpoint": "203.0.113.10:443",
                    "uuid": "bf000d23-0752-40b4-affe-68f7707a9661",
                    "public_key": "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0",
                    "short_id": "abcd",
                    "server_name": "www.cloudflare.com",
                    "dest": "www.cloudflare.com:443",
                    "flow": "xtls-rprx-vision",
                },
            }
        ],
    }
    cfg = {"outbounds": [{"type": "direct", "tag": "direct"}]}
    out = rc.sync_outbounds(cfg, routing, admin_dir=admin)
    by_tag = {o["tag"]: o for o in out["outbounds"]}
    assert by_tag["exit-west"]["type"] == "vless"
    assert by_tag["exit-west"]["server"] == "203.0.113.10"
    assert by_tag["exit-west"]["server_port"] == 443
    assert by_tag["exit-west"]["tls"]["reality"]["enabled"] is True
    assert "bind_interface" not in by_tag["exit-west"]


def test_sync_outbounds_keeps_awg_bind_interface():
    routing = {
        "default_exit": "alpha",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [
            {
                "id": "alpha",
                "label": "Alpha",
                "outbound": "exit-alpha",
                "interface": "awg-exit-alpha",
                "protocol": "awg",
            }
        ],
    }
    cfg = {"outbounds": [{"type": "direct", "tag": "direct"}]}
    out = rc.sync_outbounds(cfg, routing)
    by_tag = {o["tag"]: o for o in out["outbounds"]}
    assert by_tag["exit-alpha"]["type"] == "direct"
    assert by_tag["exit-alpha"]["bind_interface"] == "awg-exit-alpha"


def test_unhealthy_vless_uses_tcp(monkeypatch):
    from app.exits import exit_tunnel as et

    routing = {
        "default_exit": "west",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [
            {
                "id": "west",
                "label": "West",
                "outbound": "exit-west",
                "interface": "",
                "protocol": "vless-reality",
                "tunnel": {
                    "endpoint": "203.0.113.10:443",
                    "uuid": "bf000d23-0752-40b4-affe-68f7707a9661",
                    "public_key": "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0",
                    "short_id": "abcd",
                    "server_name": "www.cloudflare.com",
                    "dest": "www.cloudflare.com:443",
                },
            }
        ],
    }
    monkeypatch.setattr(ev, "tcp_endpoint_reachable", lambda endpoint, timeout=2.0: False)
    monkeypatch.setattr(ev, "clash_outbound_alive", lambda tag, timeout_ms=4000: True)
    bad = et.unhealthy_outbounds_for_routing(routing)
    assert bad == {"exit-west"}

    monkeypatch.setattr(ev, "tcp_endpoint_reachable", lambda endpoint, timeout=2.0: True)
    monkeypatch.setattr(ev, "clash_outbound_alive", lambda tag, timeout_ms=4000: False)
    assert et.unhealthy_outbounds_for_routing(routing) == {"exit-west"}

    monkeypatch.setattr(ev, "clash_outbound_alive", lambda tag, timeout_ms=4000: True)
    assert et.unhealthy_outbounds_for_routing(routing) == set()


def test_write_routing_persists_protocol(tmp_path):
    admin = tmp_path / "admin"
    admin.mkdir()
    (admin / "secrets" / "exits").mkdir(parents=True)
    data = {
        "default_exit": "west",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [
            {
                "id": "west",
                "label": "West",
                "outbound": "exit-west",
                "interface": "",
                "protocol": "vless-reality",
                "transport": "tcp",
                "tunnel": {
                    "endpoint": "203.0.113.10:443",
                    "uuid": "bf000d23-0752-40b4-affe-68f7707a9661",
                    "public_key": "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0",
                    "short_id": "abcd",
                    "server_name": "www.cloudflare.com",
                    "dest": "www.cloudflare.com:443",
                },
            }
        ],
        "exit_colors": {},
    }
    written = rc.write_routing(admin, data)
    assert written["custom_exits"][0]["protocol"] == "vless-reality"
    on_disk = json.loads((admin / "routing.json").read_text(encoding="utf-8"))
    assert on_disk["custom_exits"][0]["protocol"] == "vless-reality"
