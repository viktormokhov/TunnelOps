"""Speedtest helpers (RTT parse + Mbps conversion)."""

from app.exits import exit_path as ep


def test_rtt_regex():
    sample = "rtt min/avg/max/mdev = 12.1/15.5/22.0/3.2 ms"
    m = ep._RTT_RE.search(sample)
    assert m is not None
    assert float(m.group(2)) == 15.5
    assert float(m.group(4)) == 3.2


def test_bytes_to_mbps():
    assert ep._bytes_per_sec_to_mbps("1250000") == 10.0
    assert ep._bytes_per_sec_to_mbps("0") is None
    assert ep._bytes_per_sec_to_mbps("nope") is None


def test_clamp_size_mb():
    assert ep.clamp_size_mb(25) == 25
    assert ep.clamp_size_mb(100) == 100
    assert ep.clamp_size_mb(7) == 5
    assert ep.clamp_size_mb("nope") == 5
    assert ep._down_url(10).endswith("bytes=10000000")
    assert ep._down_url(100).endswith("bytes=99999999")


def test_path_check_direct_unknown_bypasses_routing(monkeypatch, tmp_path):
    monkeypatch.setattr(ep, "_clash_stats", lambda *_a, **_k: {"ok": False})
    monkeypatch.setattr(
        ep,
        "_ping_stats",
        lambda *_a, **_k: {
            "ok": True,
            "method": "ping",
            "latency_ms": 12,
            "jitter_ms": 2,
            "min_ms": 10,
            "max_ms": 14,
            "samples": 5,
            "target": "1.1.1.1",
        },
    )
    monkeypatch.setattr(
        ep,
        "_throughput_via_iface",
        lambda *_a, **_k: {"download_mbps": 100.0, "upload_mbps": 40.0},
    )
    out = ep.path_check_exit(tmp_path, "direct", throughput=True)
    assert out["ok"] is True
    assert out["exit_id"] == "direct"
    assert out["download_mbps"] == 100.0
    assert out["latency_ms"] == 12
