"""Interface and per-client traffic counters with period deltas."""
import json
import re
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.clients import clients_config as cc
from app.i18n import t
from app.traffic import site_traffic as st
from app.config.settings import settings

STATS_FILE = "traffic-stats.json"
SNAPSHOT_INTERVAL_SEC = 300
SNAPSHOT_RETENTION_DAYS = 90
ROLLUP_AFTER_DAYS = 14
MAX_SNAPSHOTS = 3500

# Только контракты стека TunnelOps; WAN/NIC — из /proc + default route.
BASE_INTERFACES: dict[str, str] = {
    "awg0": "VPN (AmneziaWG)",
    "wg-plain": "VPN (WireGuard)",
    "tun0": "TUN sing-box",
}

TRACKED_INTERFACES = dict(BASE_INTERFACES)

_SKIP_IFACES = frozenset({"lo", "ifb0", "ifb1"})
_SKIP_PREFIXES = ("veth", "br-", "docker", "tunl", "sit", "ip6tnl", "kube", "nflog", "nfqueue")
_NIC_RE = re.compile(r"^(eth|ens|enp|eno|enx)\w+")


def _read_proc_net_dev_raw() -> str:
    try:
        return Path("/proc/net/dev").read_text(encoding="utf-8")
    except OSError:
        return ""


def _proc_iface_names(raw: str | None = None) -> list[str]:
    text = raw if raw is not None else _read_proc_net_dev_raw()
    if ":" not in text:
        text = _docker_exec("cat", "/proc/net/dev")
    names: list[str] = []
    for line in text.splitlines():
        if ":" not in line:
            continue
        name = line.split(":", 1)[0].strip()
        if name and name not in names:
            names.append(name)
    return names


def _default_route_iface() -> str | None:
    """Iface default route (локально в netns vpn-core или через docker)."""
    raw = ""
    try:
        r = subprocess.run(
            ["ip", "-4", "route", "show", "default"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        raw = (r.stdout or "").strip()
    except (OSError, subprocess.TimeoutExpired):
        raw = ""
    if not raw:
        raw = _docker_exec("ip", "-4", "route", "show", "default")
    # default via x.x.x.x dev eth0 ...
    match = re.search(r"\bdev\s+(\S+)", raw or "")
    return match.group(1) if match else None


def _auto_iface_label(name: str, *, wan: str | None = None) -> str:
    if name in BASE_INTERFACES:
        return BASE_INTERFACES[name]
    if wan and name == wan:
        return f"Internet ({name})"
    if name.startswith(("awg-exit", "awgx-", "wg-exit")):
        return t("traffic.exit_iface", label=name)
    if name.startswith(("awg", "wg")):
        return f"VPN ({name})"
    if _NIC_RE.match(name):
        return f"NIC ({name})"
    return name


def _interesting_iface(name: str) -> bool:
    if not name or name in _SKIP_IFACES:
        return False
    if any(name.startswith(p) for p in _SKIP_PREFIXES):
        return False
    if name in BASE_INTERFACES:
        return True
    if _NIC_RE.match(name):
        return True
    return name.startswith(("awg", "wg", "tun"))


def _exit_flag_by_iface(admin_dir: Path) -> dict[str, str]:
    """iface / exit:<id> → ISO country code."""
    out: dict[str, str] = {}
    try:
        from app.routing import routing_config as rc

        for ex in rc.exits_list(rc.read_routing(admin_dir)):
            flag = str(ex.get("flag") or "").strip().lower()
            if len(flag) != 2 or not flag.isalpha():
                continue
            eid = str(ex.get("id") or "").strip()
            iface = str(ex.get("interface") or "").strip()
            if iface:
                out[iface] = flag
            elif eid:
                out[f"exit:{eid}"] = flag
    except Exception:
        pass
    return out


def tracked_interfaces(admin_dir: Path) -> dict[str, str]:
    """BASE + exit ifaces (+ synthetic exit:* без kernel iface) + /proc NIC/WAN."""
    out = dict(BASE_INTERFACES)
    try:
        from app.routing import routing_config as rc

        for ex in rc.exits_list(rc.read_routing(admin_dir)):
            eid = str(ex.get("id") or "").strip()
            label = str(ex.get("label") or eid).strip() or eid
            iface = str(ex.get("interface") or "").strip()
            if iface:
                out[iface] = t("traffic.exit_iface", label=label)
            elif eid:
                # VLESS Reality и т.п. — нет awg-exit*, строка всё равно в трафике.
                out[f"exit:{eid}"] = t("traffic.exit_iface", label=label)
    except Exception:
        pass
    wan = _default_route_iface()
    for name in _proc_iface_names():
        if name in out or not _interesting_iface(name):
            continue
        out[name] = _auto_iface_label(name, wan=wan)
    if wan and wan not in out and wan not in _SKIP_IFACES:
        out[wan] = _auto_iface_label(wan, wan=wan)
    return out

PERIODS: dict[str, timedelta] = {
    "day": timedelta(days=1),
    "week": timedelta(days=7),
    "month": timedelta(days=30),
    "all": timedelta(days=3650),
}

IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")


def stats_path(admin_dir: Path) -> Path:
    return admin_dir / STATS_FILE


def _docker_exec(*args: str) -> str:
    from app.infra import dockerutil

    cmd = ["docker", "exec", settings.amnezia_container, *args]
    try:
        r = dockerutil.run(cmd, timeout=15)
        if r.returncode != 0:
            return ""
        return r.stdout or ""
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return ""


def _parse_proc_net_dev(raw: str, tracked: dict[str, str] | None = None) -> dict[str, dict[str, int]]:
    allowed = tracked if tracked is not None else TRACKED_INTERFACES
    result: dict[str, dict[str, int]] = {}
    for line in raw.splitlines():
        if ":" not in line:
            continue
        iface, rest = line.split(":", 1)
        iface = iface.strip()
        if iface not in allowed:
            continue
        cols = rest.split()
        if len(cols) < 16:
            continue
        try:
            result[iface] = {"rx": int(cols[0]), "tx": int(cols[8])}
        except ValueError:
            continue
    return result


def _read_interface_counters(tracked: dict[str, str] | None = None) -> dict[str, dict[str, int]]:
    """Счётчики ifaces: локальный /proc (общий netns с vpn-core), иначе docker exec."""
    raw = _read_proc_net_dev_raw()
    if ":" not in raw:
        raw = _docker_exec("cat", "/proc/net/dev")
    return _parse_proc_net_dev(raw, tracked)


def _ingest_synthetic_exit_counters(
    admin_dir: Path,
    store: dict[str, Any],
    tracked: dict[str, str],
) -> dict[str, dict[str, int]]:
    """rx/tx для exit:* (VLESS) — iptables counters в vpn-core (не Clash polling)."""
    del store  # счётчики кумулятивны в kernel; ledger Clash больше не нужен
    wanted = {key for key in tracked if key.startswith("exit:")}
    if not wanted:
        return {}
    from app.infra import dockerutil

    try:
        lines = dockerutil.run_script("exit-vless-traffic.sh", timeout=45)
    except Exception:
        return {}
    result: dict[str, dict[str, int]] = {}
    for ln in lines or []:
        text = (ln or "").strip()
        if not text.startswith("exit:") or " rx=" not in text or " tx=" not in text:
            continue
        # exit:<id> rx=1 tx=2
        try:
            key, _, rest = text.partition(" ")
            parts = dict(
                p.split("=", 1) for p in rest.split() if "=" in p
            )
            rx = int(parts.get("rx", 0))
            tx = int(parts.get("tx", 0))
        except (TypeError, ValueError):
            continue
        if key in wanted:
            result[key] = {"rx": max(0, rx), "tx": max(0, tx)}
    return result


def parse_wg_peer_counters(raw: str) -> dict[str, dict[str, int]]:
    """Parse `wg show <iface> dump` peer lines into vpn_ip -> {rx, tx}."""
    by_vpn: dict[str, dict[str, int]] = {}
    merge_wg_peer_counters(by_vpn, raw)
    return by_vpn


def _vpn_from_allowed(allowed: str) -> str:
    for cidr in (allowed or "").split(","):
        ip = cidr.strip().split("/", 1)[0].strip()
        if IP_RE.match(ip):
            return ip
    return ""


def merge_wg_peer_counters(by_vpn: dict[str, dict[str, int]], raw: str) -> None:
    """Accumulate peer transfer counters from a WG dump into by_vpn."""
    lines = [line for line in (raw or "").splitlines() if line.strip()]
    for line in lines[1:]:
        parts = line.split("\t")
        if len(parts) < 7:
            continue
        vpn_ip = _vpn_from_allowed(parts[3] if len(parts) > 3 else "")
        if not vpn_ip:
            continue
        try:
            rx = int(parts[5])
            tx = int(parts[6])
        except ValueError:
            continue
        prev = by_vpn.get(vpn_ip, {"rx": 0, "tx": 0})
        by_vpn[vpn_ip] = {"rx": prev["rx"] + rx, "tx": prev["tx"] + tx}


def _wg_plain_dump_path() -> Path:
    return Path(settings.sing_box_dir) / "admin" / "wg-plain.dump"


def _awg_dump_path() -> Path:
    return Path(settings.sing_box_dir) / "admin" / "awg0.dump"


def _read_awg_dump() -> str:
    """Live `wg show awg0 dump` + cache; fallback to last good dump."""
    raw = _docker_exec("wg", "show", "awg0", "dump")
    if (raw or "").strip():
        path = _awg_dump_path()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(raw, encoding="utf-8")
        except OSError:
            pass
        return raw
    try:
        return _awg_dump_path().read_text(encoding="utf-8")
    except OSError:
        return ""


def _refresh_wg_plain_dump() -> None:
    """Best-effort live dump for wg-plain (host wg via helper; awg cannot manage it)."""
    try:
        r = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                f"container:{settings.amnezia_container}",
                "--cap-add",
                "NET_ADMIN",
                "-v",
                "/usr/bin/wg:/usr/bin/wg:ro",
                "-v",
                "/lib/x86_64-linux-gnu:/lib/x86_64-linux-gnu:ro",
                "-v",
                "/lib64:/lib64:ro",
                "ubuntu:24.04",
                "wg",
                "show",
                "wg-plain",
                "dump",
            ],
            capture_output=True,
            text=True,
            timeout=25,
        )
    except (OSError, subprocess.TimeoutExpired):
        return
    if r.returncode != 0 or not (r.stdout or "").strip():
        return
    path = _wg_plain_dump_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(r.stdout, encoding="utf-8")
    except OSError:
        return


def _read_wg_plain_dump() -> str:
    path = _wg_plain_dump_path()
    try:
        age = time.time() - path.stat().st_mtime
    except OSError:
        age = 10_000.0
    # Host scripts refresh on apply; refresh here if dump is stale/missing.
    if age >= 90:
        _refresh_wg_plain_dump()
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return ""


def _read_client_counters() -> dict[str, dict[str, int]]:
    by_vpn: dict[str, dict[str, int]] = {}
    merge_wg_peer_counters(by_vpn, _read_awg_dump())
    merge_wg_peer_counters(by_vpn, _read_wg_plain_dump())
    return by_vpn


def _load_store(admin_dir: Path) -> dict[str, Any]:
    path = stats_path(admin_dir)
    if not path.exists():
        return {"snapshots": [], "baseline": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"snapshots": [], "baseline": None}
    if not isinstance(data, dict):
        return {"snapshots": [], "baseline": None}
    data.setdefault("snapshots", [])
    return data


def _save_store(admin_dir: Path, data: dict[str, Any]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    stats_path(admin_dir).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def _snapshot_now(interfaces: dict, clients: dict) -> dict[str, Any]:
    return {
        "ts": datetime.now(timezone.utc).isoformat(),
        "interfaces": interfaces,
        "clients": clients,
    }


def _rollup_snapshots(snapshots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Older than ROLLUP_AFTER_DAYS: keep one snapshot per UTC day to save space."""
    if len(snapshots) <= MAX_SNAPSHOTS:
        return snapshots
    recent_cutoff = datetime.now(timezone.utc) - timedelta(days=ROLLUP_AFTER_DAYS)
    recent: list[dict[str, Any]] = []
    daily_latest: dict[str, dict[str, Any]] = {}
    for snap in snapshots:
        try:
            ts = datetime.fromisoformat(str(snap.get("ts", "")).replace("Z", "+00:00"))
        except ValueError:
            continue
        if ts >= recent_cutoff:
            recent.append(snap)
            continue
        day_key = ts.date().isoformat()
        prev = daily_latest.get(day_key)
        if not prev:
            daily_latest[day_key] = snap
            continue
        try:
            prev_ts = datetime.fromisoformat(str(prev["ts"]).replace("Z", "+00:00"))
        except ValueError:
            daily_latest[day_key] = snap
            continue
        if ts > prev_ts:
            daily_latest[day_key] = snap
    rolled = sorted(
        daily_latest.values(),
        key=lambda s: str(s.get("ts", "")),
    )
    merged = rolled + recent
    return merged[-MAX_SNAPSHOTS:]


def _prune_snapshots(snapshots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=SNAPSHOT_RETENTION_DAYS)
    kept: list[dict[str, Any]] = []
    for snap in snapshots:
        try:
            ts = datetime.fromisoformat(str(snap.get("ts", "")).replace("Z", "+00:00"))
        except ValueError:
            continue
        if ts >= cutoff:
            kept.append(snap)
    return _rollup_snapshots(kept)


def _should_snapshot(store: dict[str, Any]) -> bool:
    snapshots = store.get("snapshots") or []
    if not snapshots:
        return True
    try:
        last_ts = datetime.fromisoformat(str(snapshots[-1]["ts"]).replace("Z", "+00:00"))
    except (ValueError, KeyError, TypeError):
        return True
    return (datetime.now(timezone.utc) - last_ts).total_seconds() >= SNAPSHOT_INTERVAL_SEC


def _segment_delta(prev: dict[str, int], cur: dict[str, int]) -> dict[str, int]:
    """Delta between two cumulative readings; handles kernel counter reset (cur < prev)."""
    rx_cur, tx_cur = cur.get("rx", 0), cur.get("tx", 0)
    rx_prev, tx_prev = prev.get("rx", 0), prev.get("tx", 0)
    if rx_cur < rx_prev:
        rx = rx_cur
    else:
        rx = rx_cur - rx_prev
    if tx_cur < tx_prev:
        tx = tx_cur
    else:
        tx = tx_cur - tx_prev
    return {"rx": max(0, rx), "tx": max(0, tx)}


def _period_usage_for_item(
    snapshots: list[dict[str, Any]],
    period: timedelta,
    section: str,
    item_id: str,
    current: dict[str, int],
    *,
    lifetime_ok: bool = False,
) -> dict[str, int]:
    """Sum traffic across snapshots in a period, tolerating counter resets."""
    # exit:* ledger уже кумулятивен за всё время наблюдения процесса/store.
    if lifetime_ok and str(item_id).startswith("exit:"):
        return {"rx": int(current.get("rx", 0)), "tx": int(current.get("tx", 0))}
    target = datetime.now(timezone.utc) - period
    before: dict[str, int] | None = None
    in_range: list[dict[str, int]] = []

    for snap in snapshots:
        try:
            ts = datetime.fromisoformat(str(snap["ts"]).replace("Z", "+00:00"))
        except (ValueError, KeyError, TypeError):
            continue
        counters = ((snap.get(section) or {}).get(item_id)) if isinstance(snap.get(section), dict) else None
        if not counters:
            continue
        if ts < target:
            before = counters
        else:
            in_range.append(counters)

    totals = {"rx": 0, "tx": 0}
    prev = before
    for counters in in_range:
        if prev:
            seg = _segment_delta(prev, counters)
            totals["rx"] += seg["rx"]
            totals["tx"] += seg["tx"]
        prev = counters

    if prev:
        seg = _segment_delta(prev, current)
        totals["rx"] += seg["rx"]
        totals["tx"] += seg["tx"]
    elif in_range:
        # Period started after first sample: count only first→current.
        totals = _segment_delta(in_range[0], current)
    elif lifetime_ok:
        # «Всё время» без истории — текущие кумулятивные счётчики ядра.
        totals = {"rx": int(current.get("rx", 0)), "tx": int(current.get("tx", 0))}
    else:
        # День/неделя/месяц без baseline — не подставлять lifetime как период.
        totals = {"rx": 0, "tx": 0}

    return totals


def _period_deltas(
    current_map: dict[str, dict[str, int]],
    snapshots: list[dict[str, Any]],
    key: str,
) -> dict[str, dict[str, dict[str, int]]]:
    result: dict[str, dict[str, dict[str, int]]] = {}
    for period_id, period_td in PERIODS.items():
        period_vals: dict[str, dict[str, int]] = {}
        for item_id, counters in current_map.items():
            period_vals[item_id] = _period_usage_for_item(
                snapshots,
                period_td,
                key,
                item_id,
                counters,
                lifetime_ok=period_id == "all",
            )
        result[period_id] = period_vals
    return result


def collect_traffic_stats(admin_dir: Path) -> dict[str, Any]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    tracked = tracked_interfaces(admin_dir)
    interfaces = _read_interface_counters(tracked)
    clients = _read_client_counters()
    try:
        st.ingest_site_traffic(admin_dir)
    except OSError:
        pass
    store = _load_store(admin_dir)
    # VLESS exits (exit:*) — нет /proc iface; копим байты из Clash connections.
    exit_counters = _ingest_synthetic_exit_counters(admin_dir, store, tracked)
    if exit_counters:
        interfaces.update(exit_counters)

    # Периоды до записи snapshot — иначе delta(current, current)=0.
    snapshots = list(store.get("snapshots") or [])
    iface_periods = _period_deltas(interfaces, snapshots, "interfaces")
    client_periods = _period_deltas(clients, snapshots, "clients")

    if _should_snapshot(store) or exit_counters:
        if _should_snapshot(store):
            store.setdefault("snapshots", []).append(_snapshot_now(interfaces, clients))
            store["snapshots"] = _prune_snapshots(store["snapshots"])
            if not store.get("baseline"):
                store["baseline"] = _snapshot_now(interfaces, clients)
            snapshots = store["snapshots"]
        store["updated_at"] = datetime.now(timezone.utc).isoformat()
        _save_store(admin_dir, store)

    name_map = {row["vpn_ip"]: row.get("display_name") or row.get("amnezia_name") or row["vpn_ip"]
                for row in cc.list_merged_clients(admin_dir) if row.get("vpn_ip")}

    iface_flags = _exit_flag_by_iface(admin_dir)
    iface_rows = []
    for iface_id, label in tracked.items():
        cur = interfaces.get(iface_id, {"rx": 0, "tx": 0})
        periods: dict[str, Any] = {}
        for period_id in PERIODS:
            d = iface_periods[period_id].get(iface_id, cur)
            periods[period_id] = {
                "rx": d["rx"],
                "tx": d["tx"],
                "total": d["rx"] + d["tx"],
            }
        row: dict[str, Any] = {
            "id": iface_id,
            "label": label,
            "current": {"rx": cur["rx"], "tx": cur["tx"], "total": cur["rx"] + cur["tx"]},
            "periods": periods,
        }
        flag = iface_flags.get(iface_id)
        if flag:
            row["flag"] = flag
        iface_rows.append(row)

    client_rows = []
    all_vpns = sorted(set(clients) | set(name_map))
    for vpn_ip in all_vpns:
        cur = clients.get(vpn_ip, {"rx": 0, "tx": 0})
        periods: dict[str, Any] = {}
        for period_id in PERIODS:
            d = client_periods[period_id].get(vpn_ip, cur)
            periods[period_id] = {
                "rx": d["rx"],
                "tx": d["tx"],
                "total": d["rx"] + d["tx"],
            }
        client_rows.append({
            "vpn_ip": vpn_ip,
            "name": name_map.get(vpn_ip, vpn_ip),
            "current": {"rx": cur["rx"], "tx": cur["tx"], "total": cur["rx"] + cur["tx"]},
            "periods": periods,
        })

    awg0 = interfaces.get("awg0", {"rx": 0, "tx": 0})
    client_sum_rx = sum(row["current"]["rx"] for row in client_rows)
    client_sum_tx = sum(row["current"]["tx"] for row in client_rows)

    return {
        "updated_at": store.get("updated_at") or datetime.now(timezone.utc).isoformat(),
        "interfaces": iface_rows,
        "clients": client_rows,
        "snapshots_count": len(snapshots),
        "client_attribution": {
            "awg0_rx": awg0.get("rx", 0),
            "awg0_tx": awg0.get("tx", 0),
            "clients_rx_sum": client_sum_rx,
            "clients_tx_sum": client_sum_tx,
            "note": t("traffic.clients_note"),
        },
    }


def clear_client_traffic_history(admin_dir: Path, vpn_ip: str) -> dict[str, int]:
    """Reset WG traffic period counters for one client (snapshots + new baseline)."""
    vpn_ip = (vpn_ip or "").strip()
    store = _load_store(admin_dir)
    snapshots = store.get("snapshots") or []
    snapshots_touched = 0
    for snap in snapshots:
        clients = snap.get("clients")
        if isinstance(clients, dict) and vpn_ip in clients:
            clients.pop(vpn_ip, None)
            snapshots_touched += 1

    baseline = store.get("baseline")
    if isinstance(baseline, dict) and isinstance(baseline.get("clients"), dict):
        baseline["clients"].pop(vpn_ip, None)

    interfaces = _read_interface_counters()
    clients = _read_client_counters()
    store.setdefault("snapshots", []).append(_snapshot_now(interfaces, clients))
    store["snapshots"] = _prune_snapshots(store["snapshots"])
    store["updated_at"] = datetime.now(timezone.utc).isoformat()
    _save_store(admin_dir, store)
    return {"snapshots_touched": snapshots_touched}


def sample_interface_rates(admin_dir: Path, interval: float = 0.6) -> list[dict[str, Any]]:
    tracked = tracked_interfaces(admin_dir)
    a = _read_interface_counters(tracked)
    time.sleep(max(0.2, float(interval)))
    b = _read_interface_counters(tracked)
    rows: list[dict[str, Any]] = []
    for iface_id, label in tracked.items():
        a0 = a.get(iface_id, {"rx": 0, "tx": 0})
        b0 = b.get(iface_id, {"rx": 0, "tx": 0})
        dt = max(0.2, float(interval))
        rx_bps = max(0.0, (b0["rx"] - a0["rx"]) / dt)
        tx_bps = max(0.0, (b0["tx"] - a0["tx"]) / dt)
        rows.append({
            "id": iface_id,
            "label": label,
            "rx_bps": rx_bps,
            "tx_bps": tx_bps,
            "total_bps": rx_bps + tx_bps,
        })
    return rows
