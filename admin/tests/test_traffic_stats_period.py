"""Периоды трафика: не подставлять lifetime вместо day/week/month."""

from datetime import datetime, timedelta, timezone

from app.traffic import traffic_stats as ts


def test_period_usage_no_history_finite_is_zero():
    now = {"rx": 1_000_000, "tx": 2_000_000}
    out = ts._period_usage_for_item([], timedelta(days=30), "interfaces", "eth0", now)
    assert out == {"rx": 0, "tx": 0}


def test_period_usage_no_history_all_uses_lifetime():
    now = {"rx": 1_000_000, "tx": 2_000_000}
    out = ts._period_usage_for_item(
        [],
        timedelta(days=3650),
        "interfaces",
        "eth0",
        now,
        lifetime_ok=True,
    )
    assert out == now


def test_period_usage_sums_deltas():
    t0 = datetime.now(timezone.utc) - timedelta(days=40)
    t1 = datetime.now(timezone.utc) - timedelta(days=10)
    snaps = [
        {"ts": t0.isoformat(), "interfaces": {"eth0": {"rx": 100, "tx": 50}}},
        {"ts": t1.isoformat(), "interfaces": {"eth0": {"rx": 400, "tx": 200}}},
    ]
    cur = {"rx": 500, "tx": 260}
    out = ts._period_usage_for_item(
        snaps, timedelta(days=30), "interfaces", "eth0", cur
    )
    # before@40d=100/50 → @10d +300/+150 → current +100/+60
    assert out == {"rx": 400, "tx": 210}


def test_interesting_discovers_awg_exit():
    assert ts._interesting_iface("awg-exit")
    assert ts._interesting_iface("wg-plain")
    assert ts._interesting_iface("ens3")
    assert ts._interesting_iface("enp0s3")
    assert not ts._interesting_iface("lo")
    assert not ts._interesting_iface("veth0abc")


def test_auto_label_uses_default_route_as_internet():
    assert ts._auto_iface_label("ens3", wan="ens3") == "Internet (ens3)"
    assert ts._auto_iface_label("eth1", wan="ens3") == "NIC (eth1)"
    assert "eth0" not in ts.BASE_INTERFACES
    assert "eth1" not in ts.BASE_INTERFACES
