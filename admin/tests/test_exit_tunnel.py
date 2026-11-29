from app.exits import exit_tunnel as et
from app.routing import routing_config as rc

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
