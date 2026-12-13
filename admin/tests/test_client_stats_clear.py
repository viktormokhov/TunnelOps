import json
from datetime import datetime, timezone

from app.traffic import client_dest_history as cdh
from app.traffic import site_traffic as st
from app.traffic import traffic_stats as ts


def _write_site_store(admin_dir, vpn_ip: str) -> None:
    st._save_store(
        admin_dir,
        {
            "conn_state": {"c1": {"src": vpn_ip, "site": "example.com", "upload": 1, "download": 2, "ts": 1}},
            "daily": {"2026-06-24": {vpn_ip: {"example.com": 1000, "other.com": 500}}},
        },
    )


def _write_dest_store(admin_dir, vpn_ip: str) -> None:
    cdh._save_history(
        admin_dir,
        {
            "clients": {
                vpn_ip: {
                    "1.2.3.4": {"first_seen": "x", "last_seen": "y", "hits": 2},
                    "5.6.7.8": {"first_seen": "x", "last_seen": "y", "hits": 1},
                }
            }
        },
    )


def _write_traffic_store(admin_dir, vpn_ip: str) -> None:
    snap = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "interfaces": {},
        "clients": {vpn_ip: {"rx": 10, "tx": 20}},
    }
    ts._save_store(admin_dir, {"snapshots": [snap], "baseline": snap})


def test_clear_client_site_stats(admin_dir):
    _write_site_store(admin_dir, "10.8.1.2")
    result = st.clear_client_site_stats(admin_dir, "10.8.1.2")
    assert result["sites_removed"] == 2
    assert result["connections_removed"] == 1
    store = st._load_store(admin_dir)
    assert "10.8.1.2" not in (store.get("daily") or {}).get("2026-06-24", {})


def test_clear_client_dest_history(admin_dir):
    _write_dest_store(admin_dir, "10.8.1.3")
    result = cdh.clear_client_history(admin_dir, "10.8.1.3")
    assert result["addresses_removed"] == 2
    data = cdh._load_history(admin_dir)
    assert "10.8.1.3" not in data.get("clients", {})


def test_clear_client_traffic_history(admin_dir, monkeypatch):
    _write_traffic_store(admin_dir, "10.8.1.4")
    monkeypatch.setattr(ts, "_read_interface_counters", lambda: {})
    monkeypatch.setattr(ts, "_read_client_counters", lambda: {"10.8.1.4": {"rx": 99, "tx": 88}})

    result = ts.clear_client_traffic_history(admin_dir, "10.8.1.4")
    assert result["snapshots_touched"] == 1
    store = ts._load_store(admin_dir)
    last = store["snapshots"][-1]
    assert last["clients"]["10.8.1.4"] == {"rx": 99, "tx": 88}


def test_clear_client_stats_service(admin_dir, monkeypatch):
    from app import services

    _write_site_store(admin_dir, "10.8.1.5")
    _write_dest_store(admin_dir, "10.8.1.5")
    _write_traffic_store(admin_dir, "10.8.1.5")
    monkeypatch.setattr(services, "ADMIN_DIR", admin_dir)
    monkeypatch.setattr("app.services._common.ADMIN_DIR", admin_dir)
    monkeypatch.setattr(services, "ensure_admin_files", lambda: None)
    monkeypatch.setattr("app.services._common.ensure_admin_files", lambda: None)
    monkeypatch.setattr(ts, "_read_interface_counters", lambda: {})
    monkeypatch.setattr(ts, "_read_client_counters", lambda: {"10.8.1.5": {"rx": 1, "tx": 2}})

    out = services.clear_client_stats("10.8.1.5", scope="all")
    assert out["ok"] is True
    assert out["cleared"]["site_stats"]["sites_removed"] == 2
    assert out["cleared"]["dest_history"]["addresses_removed"] == 2

    _write_dest_store(admin_dir, "10.8.1.5")
    sites_only = services.clear_client_stats("10.8.1.5", scope="sites")
    assert "site_stats" in sites_only["cleared"]
    assert "dest_history" not in sites_only["cleared"]
    assert len(cdh._load_history(admin_dir).get("clients", {}).get("10.8.1.5", {})) == 2

    dest_only = services.clear_client_stats("10.8.1.5", scope="dest")
    assert "dest_history" in dest_only["cleared"]
    assert "site_stats" not in dest_only["cleared"]