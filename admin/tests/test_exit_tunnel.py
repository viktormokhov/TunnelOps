from app.exits import exit_tunnel as et
from app.routing import routing_config as rc


def test_endpoint_host_port():
    assert et.endpoint_host_port("1.2.3.4:4568") == ("1.2.3.4", 4568)
    assert et.endpoint_host_port("[2001:db8::1]:443") == ("2001:db8::1", 443)
    assert et.endpoint_host_port("") is None
    assert et.endpoint_host_port("no-port") is None


def test_host_reachable_icmp(monkeypatch):
    class Fake:
        returncode = 0

    monkeypatch.setattr(
        et.subprocess,
        "run",
        lambda *a, **k: Fake(),
    )
    assert et.host_reachable("8.8.8.8:53") is True


def test_attach_host_reachability(monkeypatch):
    monkeypatch.setattr(et, "host_reachable", lambda ep, **k: ep.startswith("1."))
    exits = [
        {"tunnel_status": {"endpoint": "1.2.3.4:1"}},
        {"tunnel_status": {"endpoint": "9.9.9.9:1"}},
        {"tunnel_status": {}},
    ]
    et.attach_host_reachability(exits)
    assert exits[0]["tunnel_status"]["host_reachable"] is True
    assert exits[1]["tunnel_status"]["host_reachable"] is False
    assert exits[2]["tunnel_status"]["host_reachable"] is None


EXIT_ALPHA = {
    "id": "alpha",
    "label": "Alpha",
    "outbound": "exit-alpha",
    "interface": "awg-exit",
}
EXIT_BETA = {
    "id": "beta",
    "label": "Beta",
    "outbound": "exit-beta",
    "interface": "awg-exit-beta",
}


def test_unhealthy_skips_unused_exit(monkeypatch):
    routing = {
        "default_exit": "alpha",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [EXIT_ALPHA],
    }
    calls: list[str] = []

    def fake_healthy(iface: str, *, max_age_sec: int = 180) -> bool:
        calls.append(iface)
        return iface == "awg-exit"

    monkeypatch.setattr(et, "tunnel_is_healthy", fake_healthy)
    monkeypatch.setattr(et, "refresh_tunnel_handshake", lambda iface: False)

    bad = et.unhealthy_outbounds_for_routing(routing)
    assert bad == set()
    assert calls == ["awg-exit"]


def test_unhealthy_refreshes_before_reject(monkeypatch):
    routing = {
        "default_exit": "beta",
        "domain_routes": [],
        "ip_cidr_routes": [],
        "custom_exits": [EXIT_BETA],
    }
    refreshed: list[str] = []
    checks = {"awg-exit-beta": 0}

    def fake_healthy(iface: str, *, max_age_sec: int = 180) -> bool:
        checks[iface] = checks.get(iface, 0) + 1
        return checks[iface] > 1

    monkeypatch.setattr(et, "tunnel_is_healthy", fake_healthy)
    monkeypatch.setattr(
        et,
        "refresh_tunnel_handshake",
        lambda iface: refreshed.append(iface) or True,
    )

    bad = et.unhealthy_outbounds_for_routing(routing)
    assert bad == set()
    assert refreshed == ["awg-exit-beta"]
    assert rc.used_outbounds_for_routing(routing) == {"exit-beta"}
