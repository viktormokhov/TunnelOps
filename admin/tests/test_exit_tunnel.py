from app.exits import exit_tunnel as et
from app.routing import routing_config as rc


def test_awg_exit_iface_fits_linux_ifnamSIZ():
    assert len(et.awg_exit_iface("stockholm")) <= 15
    assert et.awg_exit_iface("stockholm") == "awgx-stockholm"
    assert len(et.awg_exit_iface("verylongexitnamehere")) <= 15
    assert rc.INTERFACE_RE.match(et.awg_exit_iface("stockholm"))


def test_read_conf_obfuscation_parses_hpk(monkeypatch):
    conf = "\n".join(
        [
            "[Interface]",
            "PrivateKey = x",
            "HeaderProtectionKey = abcDEF123=",
            "S4 = 12",
            "Jc = 4",
            "",
            "[Peer]",
            "PublicKey = y",
            "S4 = 99",
            "",
        ]
    )

    class Fake:
        returncode = 0
        stdout = conf
        stderr = ""

    monkeypatch.setattr(et, "_docker_exec", lambda *a, **k: Fake())
    obf = et.read_conf_obfuscation("awg-exit")
    assert obf["HeaderProtectionKey"] == "abcDEF123="
    assert obf["S4"] == "12"
    assert obf["Jc"] == "4"
    assert "PublicKey" not in obf


def test_normalize_obfuscation_live_fills_hpk_gap():
    live = {"Jc": "4", "S4": "12", "HeaderProtectionKey": "liveHpk="}
    routed = {"Jc": "4", "S4": "12"}
    healed = et.normalize_obfuscation(routed, base=live)
    assert healed["HeaderProtectionKey"] == "liveHpk="
    assert healed["S4"] == "12"


def test_generate_obfuscation_complete():
    obf = et.generate_obfuscation(with_hpk=True)
    for key in et.OBFUSCATION_KEYS:
        assert key in obf and str(obf[key]).strip()
    assert "HeaderProtectionKey" in obf
    assert len(obf["HeaderProtectionKey"]) >= 40
    assert "-" in obf["H1"]
    assert not et.h_ranges_overlap(obf)
    et.require_awg_obfuscation(obf)


def test_generate_obfuscation_h_ranges_never_overlap():
    for _ in range(40):
        assert not et.h_ranges_overlap(et.generate_obfuscation(with_hpk=False))


def test_require_awg_obfuscation_rejects_overlapping_h():
    obf = et.generate_obfuscation(with_hpk=False)
    obf["H1"] = "100-500"
    obf["H2"] = "200-600"
    try:
        et.require_awg_obfuscation(obf)
        assert False, "expected ValueError"
    except ValueError as exc:
        assert "non-overlapping" in str(exc)


def test_normalize_tunnel_keeps_custom_obfuscation_only():
    custom = et.generate_obfuscation(with_hpk=True)
    custom["Jc"] = "9"
    tun = et.normalize_tunnel(
        {
            "endpoint": "1.2.3.4:51820",
            "peer_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            "private_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
            "address": "10.77.1.2/32",
            "obfuscation": custom,
        }
    )
    assert tun is not None
    assert tun["obfuscation"]["Jc"] == "9"
    assert tun["obfuscation"]["HeaderProtectionKey"] == custom["HeaderProtectionKey"]


def test_normalize_tunnel_without_obfuscation_is_empty():
    tun = et.normalize_tunnel(
        {
            "endpoint": "1.2.3.4:51820",
            "peer_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            "address": "10.77.1.2/32",
        }
    )
    assert tun is not None
    assert tun["obfuscation"] == {}


def test_merge_tunnel_obfuscation_partial():
    base = {
        "endpoint": "1.2.3.4:51820",
        "peer_public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        "private_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
        "address": "10.77.1.2/32",
        "obfuscation": et.generate_obfuscation(with_hpk=True),
    }
    merged = et.merge_tunnel({"obfuscation": {"Jc": "7"}}, base)
    assert merged is not None
    assert merged["obfuscation"]["Jc"] == "7"
    assert merged["obfuscation"]["H1"] == base["obfuscation"]["H1"]


def test_require_awg_obfuscation_rejects_incomplete():
    try:
        et.require_awg_obfuscation({"Jc": "4"})
        assert False, "expected ValueError"
    except ValueError as exc:
        assert "incomplete" in str(exc)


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


def test_host_reachable_uses_ssh_port(monkeypatch):
    import socket as socket_mod

    monkeypatch.setattr(
        et.subprocess,
        "run",
        lambda *a, **k: (_ for _ in ()).throw(OSError("no ping")),
    )
    seen: list[int] = []

    class Conn:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_conn(addr, timeout=0):
        _host, port = addr
        seen.append(port)
        if port == 7722:
            return Conn()
        raise OSError("refused")

    monkeypatch.setattr(socket_mod, "create_connection", fake_conn)
    assert et.host_reachable("64.188.70.19:42662", tcp_ports=(7722,)) is True
    assert seen[0] == 7722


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


def test_attach_host_reachability_passes_ssh_port(monkeypatch):
    seen: list[tuple] = []

    def fake(ep, **k):
        seen.append((ep, k.get("tcp_ports")))
        return True

    monkeypatch.setattr(et, "host_reachable", fake)
    exits = [
        {
            "ssh_port": 7722,
            "tunnel_status": {"endpoint": "64.188.70.19:42662"},
        },
    ]
    et.attach_host_reachability(exits)
    assert seen == [("64.188.70.19:42662", (7722,))]
    assert exits[0]["tunnel_status"]["host_reachable"] is True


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
