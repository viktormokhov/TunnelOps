from app.traffic import system_health as sh


def test_plain_release_notes_strips_markdown():
    raw = "## :memo: Release Notes\n\n* Fixes and improvements\n\n### Important\n- [foo](https://x) **bar**"
    out = sh._plain_release_notes(raw, limit=200)
    assert ":memo:" not in out
    assert "Release Notes" not in out
    assert "https://" not in out
    assert "**" not in out
    assert "• Fixes and improvements" in out
    assert "• foo bar" in out or ("foo" in out and "bar" in out)
    assert "\n\n" not in out


def test_parse_container_network_ips_ports_and_vip():
    inspect = {
        "HostConfig": {"NetworkMode": "vpn-internal"},
        "NetworkSettings": {
            "Networks": {"vpn-internal": {"IPAddress": "172.30.0.53"}},
            "Ports": {"53/udp": None, "53/tcp": None, "3000/tcp": None},
        },
        "Config": {"ExposedPorts": {"53/udp": {}}},
    }
    net = sh.parse_container_network(inspect, vip="10.8.1.252")
    assert net["ips"] == ["10.8.1.252", "172.30.0.53"]
    assert "53/udp" in net["ports"]
    assert "3000/tcp" in net["ports"]
    assert net["shared_netns"] is None
    assert net["net_ips"] == [{"network": "vpn-internal", "ip": "172.30.0.53"}]
    access = sh._access_rows("adguardhome", net)
    assert access == [
        {"label": "dns", "value": "10.8.1.252"},
        {"label": "dns", "value": "172.30.0.53"},
    ]


def test_vpn_core_access_skips_bridge_and_admin(monkeypatch):
    monkeypatch.setattr(sh, "_vless_listen_port", lambda: 8443)
    net = {
        "ports_obj": {
            "8088/tcp": [{"HostIp": "127.0.0.1", "HostPort": "8088"}],
            "997/udp": [{"HostIp": "0.0.0.0", "HostPort": "997"}],
        },
        "net_ips": [
            {"network": "bridge", "ip": "172.17.0.2"},
            {"network": "vpn-internal", "ip": "172.30.0.3"},
        ],
        "ips": ["172.17.0.2", "172.30.0.3"],
    }
    access = sh._access_rows("vpn-core", net)
    assert access == [
        {"label": "awg", "value": "997/udp"},
        {"label": "vless", "value": "8443/tcp"},
        {"label": "vpn-internal", "value": "172.30.0.3"},
    ]


def test_parse_container_network_shared_netns():
    net = sh.parse_container_network(
        {
            "HostConfig": {"NetworkMode": "container:abc"},
            "NetworkSettings": {"Networks": {}, "Ports": {}},
            "Config": {},
        }
    )
    assert net["shared_netns"] == "vpn-core"
    assert net["ips"] == []


def test_ndpi_health_missing_module(monkeypatch):
    monkeypatch.setattr(sh, "_kernel_release", lambda: "7.0.0-44-generic")
    monkeypatch.setattr(sh, "_ndpi_module_loaded", lambda: False)
    monkeypatch.setattr(
        sh,
        "_ndpi_modinfo_via_host",
        lambda: {"vermagic": "", "srcversion": "", "filename": ""},
    )
    monkeypatch.setattr(sh, "_ndpi_protocol_count", lambda: 0)
    monkeypatch.setattr(sh, "_github_latest_tag", lambda _repo: "1.0.0")

    row = sh.ndpi_health()
    assert row["name"] == "xt_ndpi"
    assert row["loaded"] is False
    assert row["status"] == "missing"
    assert row["running"] is False
    assert row["update_available"] is True


def test_tunnel_ops_upstream_marks_python_and_react(monkeypatch):
    monkeypatch.setattr(
        sh,
        "_github_latest_release",
        lambda repo: {
            "python/cpython": {"tag": "3.15.1", "notes": "py notes"},
            "facebook/react": {"tag": "19.2.1", "notes": "re notes"},
        }.get(repo, {"tag": None, "notes": None}),
    )
    up = sh._tunnel_ops_upstream({"python": "3.15.0", "react": "19.2.0"})
    assert up["update"] is True
    assert up["latest"] == "Python 3.15.1 · React 19.2.1"
    assert "Python 3.15.0 → 3.15.1" in (up["notes"] or "")
    assert "React 19.2.0 → 19.2.1" in (up["notes"] or "")

    ok = sh._tunnel_ops_upstream({"python": "3.15.1", "react": "19.2.1"})
    assert ok["update"] is False
    assert ok["latest"] is None


def test_parse_host_apt_lines_upgradable():
    row = sh.parse_host_apt_lines(
        [
            "os=Ubuntu 24.04.1 LTS",
            "kernel=6.8.0-51-generic",
            "uptime_sec=3600",
            "reboot_required=0",
            "apt_cache_age_sec=7200",
            "upgradable=2",
            "packages=curl,openssl",
            "ok=1",
        ]
    )
    assert row["os"] == "Ubuntu 24.04.1 LTS"
    assert row["upgradable"] == 2
    assert row["packages"] == ["curl", "openssl"]
    assert row["update_available"] is True
    assert row["ok"] is True
    assert row["reboot_required"] is False


def test_ndpi_health_loaded_ok(monkeypatch):
    monkeypatch.setattr(sh, "_kernel_release", lambda: "7.0.0-44-generic")
    monkeypatch.setattr(sh, "_ndpi_module_loaded", lambda: True)
    monkeypatch.setattr(
        sh,
        "_ndpi_modinfo_via_host",
        lambda: {
            "vermagic": "7.0.0-44-generic SMP preempt mod_unload modversions",
            "srcversion": "ABC123",
            "filename": "/lib/modules/7.0.0-44-generic/updates/xt_ndpi.ko",
        },
    )
    monkeypatch.setattr(sh, "_ndpi_protocol_count", lambda: 42)
    monkeypatch.setattr(sh, "_github_latest_tag", lambda _repo: "abc")

    row = sh.ndpi_health()
    assert row["loaded"] is True
    assert row["kernel_ok"] is True
    assert row["running"] is True
    assert row["status"] == "loaded"
    assert row["protocols"] == 42
    assert row["version"] == "7.0.0-44-generic"
    assert row["update_available"] is False
