"""Apply sing-box, geo SRS, iptables, and access in one pass."""

from app.infra import dockerutil
import hashlib
import json
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

from app.clients import clients_config as cc
from app.clients import clients_live as cl
from app.config.settings import settings
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc
from app.traffic import access_policy as ap
from app.traffic import site_traffic as st
from app.traffic import traffic_policy as tp

from . import _common
from ._common import ensure_admin_files, read_lines
from .access import _apply_access_policy
from .routing_events import invalidate_routing_cache
from .routing_settings import (
    _apply_disabled_iptables,
    _apply_traffic_rates,
    _write_traffic_policy,
    _write_traffic_rates,
)
from .singbox_util import _sanitize_singbox_config, _strip_admin_rules, host_netns_container

def _refresh_enter_routing() -> str:
    """Re-apply policy routing after sing-box restart (shared netns with Amnezia)."""
    vpn_subnet = settings.vpn_subnet
    vpn_internal_subnet = settings.vpn_internal_subnet
    script = (
        "for i in $(seq 1 80); do ip link show tun0 >/dev/null 2>&1 && break; sleep 0.05; done; "
        "if ! ip link show tun0 >/dev/null 2>&1; then echo 'tun0 missing'; exit 1; fi; "
        "ip route replace default dev tun0 table 100; "
        f"ip route replace {vpn_internal_subnet} dev eth1 table 100 2>/dev/null || true; "
        f"ip rule add to {vpn_subnet} lookup main priority 50 2>/dev/null || true; "
        f"ip rule add to {vpn_internal_subnet} lookup main priority 45 2>/dev/null || true; "
        f"ip rule add from {vpn_subnet} lookup 100 priority 100 2>/dev/null || true; "
        "echo OK"
    )
    try:
        r = dockerutil.run(
            ["docker", "exec", host_netns_container(), "bash", "-lc", script],
            capture_output=True,
            text=True,
            timeout=45,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"enter routing: {exc}"
    if r.returncode != 0:
        return f"enter routing: {(r.stderr or r.stdout).strip()[:120]}"
    return "enter routing: OK"


def _close_clash_connections() -> str:
    url = f"{settings.clash_api_url.rstrip('/')}/connections"
    headers = {"Authorization": f"Bearer {settings.clash_api_secret}"}
    last_err = ""
    # Fast reload path: API appears within ~1s; don't burn 6s waiting.
    for attempt in range(8):
        req = urllib.request.Request(url, method="DELETE", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=1.5) as resp:
                if 200 <= resp.status < 300:
                    return "clash connections: flushed"
        except urllib.error.HTTPError as exc:
            if 200 <= exc.code < 300:
                return "clash connections: flushed"
            last_err = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = str(exc)
        time.sleep(0.15)
    return f"clash connections: {last_err or 'timeout'}"


def _nudge_wg_clients() -> str:
    """Brief peer remove + syncconf to force client re-handshake (like toggling VPN)."""
    container = host_netns_container()
    try:
        r = dockerutil.run(
            ["docker", "exec", container, "wg", "show", "awg0", "dump"],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"wg nudge: {exc}"
    if r.returncode != 0:
        return f"wg nudge: {(r.stderr or r.stdout).strip()[:120]}"
    peers = [
        line.split("\t", 1)[0].strip()
        for line in (r.stdout or "").splitlines()[1:]
        if line.strip()
    ]
    if not peers:
        return "wg nudge: no peers"
    for peer in peers:
        dockerutil.run(
            ["docker", "exec", container, "wg", "set", "awg0", "peer", peer, "remove"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    script = "awg syncconf awg0 <(awg-quick strip /opt/amnezia/awg/awg0.conf)"
    try:
        sync = dockerutil.run(
            ["docker", "exec", container, "bash", "-lc", script],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"wg nudge: {exc}"
    cl._wg_handshake_at = 0.0
    cl._wg_cache_at = 0.0
    if sync.returncode != 0:
        return f"wg nudge: syncconf {(sync.stderr or sync.stdout)[:120]}"
    return f"wg nudge: {len(peers)} peer(s)"


def _post_singbox_restart() -> list[str]:
    return [_refresh_enter_routing(), _close_clash_connections()]


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _stamp_path(name: str) -> Path:
    return _common.ADMIN_DIR / f".apply-{name}.sha256"


def _unchanged(name: str, payload: str) -> bool:
    stamp = _stamp_path(name)
    return stamp.exists() and stamp.read_text(encoding="utf-8").strip() == _sha(payload)


def _mark(name: str, payload: str) -> None:
    _common.ADMIN_DIR.mkdir(parents=True, exist_ok=True)
    _stamp_path(name).write_text(_sha(payload) + "\n", encoding="utf-8")


def _build_geo_srs(geo_domains: list[str]) -> str:
    sb = Path(settings.sing_box_dir) / "sing-box"
    payload = "\n".join(geo_domains) + "\n"
    srs = Path(settings.sing_box_dir) / "geo-blocked.srs"
    if not geo_domains:
        # Empty AdGuard list → sing-box convert FATAL; keep prior stamp/srs if any.
        _mark("geo", payload)
        return "geo-blocked.srs (0 dom.): skip (empty)"
    if srs.exists() and _unchanged("geo", payload):
        return f"geo-blocked.srs ({len(geo_domains)} dom.): cached"
    geo_lst = Path(settings.sing_box_dir) / "geo-domains.lst"
    geo_lst.write_text(payload, encoding="utf-8")
    r = subprocess.run(
        [str(sb), "rule-set", "convert", "--type", "adguard", "-o", "geo-blocked.srs", "geo-domains.lst"],
        cwd=settings.sing_box_dir,
        capture_output=True,
        text=True,
        timeout=120,
    )
    if r.returncode == 0:
        _mark("geo", payload)
    return f"geo-blocked.srs ({len(geo_domains)} dom.): {'OK' if r.returncode == 0 else r.stderr[:120]}"


def _reload_singbox() -> list[str]:
    """Fast reload: signal supervisor loop to restart sing-box process (no docker restart/apt)."""
    results: list[str] = []
    # Drop old tun briefly; start.sh loop brings sing-box back.
    r = dockerutil.run([
            "docker",
            "exec",
            settings.docker_container,
            "pkill",
            "-TERM",
            "-f",
            "/opt/sing-box/sing-box run",
        ],
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    # pkill returns 1 when no process matched — treat as soft ok (will still wait for tun0)
    if r.returncode not in (0, 1):
        results.append(f"reload sing-box: pkill {(r.stderr or r.stdout).strip()[:120]}")
        # Fallback for broken supervisor
        rr = dockerutil.run(
            ["docker", "restart", settings.docker_container],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        results.append(f"restart sing-box: {'OK' if rr.returncode == 0 else rr.stderr[:120]}")
    else:
        results.append("reload sing-box: OK")
    results.extend(_post_singbox_restart())
    return results


def _write_singbox_config(cfg: dict) -> list[str]:
    sb = Path(settings.sing_box_dir) / "sing-box"
    results: list[str] = []
    clean_cfg = _sanitize_singbox_config(json.loads(json.dumps(cfg)))
    _common.CONFIG_FILE.write_text(
        json.dumps(clean_cfg, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    r = subprocess.run(
        [str(sb), "check", "-c", "config.json"],
        cwd=settings.sing_box_dir,
        capture_output=True,
        text=True,
        timeout=30,
    )
    results.append(f"sing-box check: {'OK' if r.returncode == 0 else (r.stderr or r.stdout)[:120]}")
    if r.returncode != 0:
        return results
    results.extend(_reload_singbox())
    return results


def apply_changes(*, nudge_clients: bool = False, probe_health: bool = True) -> dict:
    """Пересобрать sing-box. probe_health=False — без WG/TCP probe exit (быстрее для geo-списка)."""
    ensure_admin_files()
    results: list[str] = []

    geo_domains = read_lines(_common.GEO_FILE)
    results.append(_build_geo_srs(geo_domains))

    stored_clients = cc.read_clients_file(_common.ADMIN_DIR)
    blocks = stored_clients.get("blocks", [])
    disabled = stored_clients.get("disabled", [])
    rate_limits = stored_clients.get("rate_limits", [])
    site_blocks = stored_clients.get("site_blocks", [])

    policy_payload = json.dumps({"blocks": blocks, "disabled": disabled}, sort_keys=True, ensure_ascii=False)
    rates_payload = json.dumps(rate_limits, sort_keys=True, ensure_ascii=False)
    _write_traffic_policy(blocks, disabled)
    _write_traffic_rates(rate_limits)

    routing = rc.read_routing(_common.ADMIN_DIR)
    client_exits = cc.read_client_exits(_common.ADMIN_DIR)
    unhealthy: set[str] = set()
    if probe_health:
        unhealthy = et.unhealthy_outbounds_for_routing(
            routing,
            client_exits=cc.exits_by_vpn(_common.ADMIN_DIR),
            admin_dir=_common.ADMIN_DIR,
        )
        if unhealthy:
            unhealthy = et.unhealthy_outbounds_for_routing(
                routing,
                client_exits=cc.exits_by_vpn(_common.ADMIN_DIR),
                admin_dir=_common.ADMIN_DIR,
                include_all=True,
            )
    cfg = json.loads(_common.CONFIG_FILE.read_text(encoding="utf-8"))
    cfg = _strip_admin_rules(cfg)
    cfg = rc.strip_destination_ip_cidr_rules(cfg)
    cfg = rc.strip_managed_domain_route_rules(cfg, routing)
    cfg = rc.restore_persisted_fail_closed(cfg, routing)
    from app.clients import vless_clients as vc

    cfg = vc.sync_vless_inbound(cfg, _common.ADMIN_DIR)
    cfg = rc.sync_outbounds(cfg, routing)
    cfg = rc.remap_orphan_exit_outbounds(cfg, routing)
    cfg = rc.apply_tunnel_default(cfg, routing)
    cfg = rc.apply_fail_closed(
        cfg,
        unhealthy,
        fail_closed=rc.fail_closed_enabled(routing),
    )
    from app.routing.dpi_bypass import build_dpi_bypass_rules

    client_exit_rules = rc.build_client_exit_rules(
        client_exits, routing, cfg, unhealthy_outbounds=unhealthy
    )
    from app.traffic import access_policy as ap

    lan_bypass_rules = rc.build_lan_bypass_rules(ap.read_policy(_common.ADMIN_DIR))
    client_routes = stored_clients.get("client_routes", [])
    client_route_rules = rc.build_client_route_rules(
        client_routes, routing, unhealthy_outbounds=unhealthy
    )
    vless_policy_rules = vc.build_policy_rules(
        vc.read_clients(_common.ADMIN_DIR),
        routing,
        cfg,
        unhealthy_outbounds=unhealthy,
    )
    # Порядок: TLS fragment (не terminates) → LAN → all_traffic (бьёт geo/DPI/domain)
    # → персональные routes → DPI route → client geo-exit → global domain/ip.
    dpi_rules = build_dpi_bypass_rules(routing)
    dpi_opts = [r for r in dpi_rules if r.get("action") == "route-options"]
    dpi_routes = [r for r in dpi_rules if r.get("action") != "route-options"]
    full_exit_rules = [r for r in client_exit_rules if r.get("_admin_client_full_exit")]
    tunnel_exit_rules = [
        r for r in client_exit_rules if not r.get("_admin_client_full_exit")
    ]
    admin_rules = (
        dpi_opts
        + lan_bypass_rules
        + full_exit_rules
        + client_route_rules
        + dpi_routes
        + tunnel_exit_rules
        + rc.build_admin_rules(routing, unhealthy_outbounds=unhealthy)
    )
    disabled_rules = tp.build_disabled_client_rules(disabled)
    traffic_rules = tp.build_traffic_block_rules(blocks)
    site_block_rules = tp.build_site_block_rules(site_blocks)
    rules = cfg.setdefault("route", {}).get("rules", [])
    sniff_idx = next((i for i, rule in enumerate(rules) if rule.get("action") == "sniff"), 0)
    # Amnezia rules stay source_ip_cidr-based; VLESS rules are auth_user-only.
    cfg["route"]["rules"] = (
        rules[: sniff_idx + 1]
        + disabled_rules
        + traffic_rules
        + site_block_rules
        + vless_policy_rules
        + admin_rules
        + rules[sniff_idx + 1 :]
    )
    custom_count = len(routing.get("custom_exits", []))
    unhealthy_label = ",".join(sorted(unhealthy)) if unhealthy else "none"
    results.append(
        f"exits: {len(rc.merged_exits(routing))} (custom {custom_count}) · "
        f"unhealthy: {unhealthy_label} · disabled: {len(disabled)} · "
        f"traffic blocks: {len(traffic_rules)} · site blocks: {len(site_block_rules)} · "
        f"client routes: {len(client_route_rules)} · "
        f"client exits: {len(client_exits)} · "
        f"vless policy: {len(vless_policy_rules)} · "
        f"rate limits: {len(rate_limits)}"
    )
    results.extend(_write_singbox_config(cfg))
    if nudge_clients:
        results.append(_nudge_wg_clients())

    if _unchanged("iptables-disabled", policy_payload):
        results.append("iptables disabled: cached")
    else:
        msg = _apply_disabled_iptables(disabled)
        results.append(msg)
        if "OK" in msg or msg.startswith("iptables disabled: OK"):
            _mark("iptables-disabled", policy_payload)

    if _unchanged("traffic-rates", rates_payload):
        results.append("traffic-rates: cached")
    else:
        msg = _apply_traffic_rates(rate_limits)
        results.append(msg)
        if "OK" in msg or "applied" in msg.lower():
            _mark("traffic-rates", rates_payload)

    access = ap.read_policy(_common.ADMIN_DIR)
    access_payload = json.dumps(access, sort_keys=True, ensure_ascii=False)
    if _unchanged("access-policy", access_payload):
        results.append("access-policy: cached")
    else:
        msg = _apply_access_policy(access)
        results.append(msg)
        if msg.startswith("access-policy: OK"):
            _mark("access-policy", access_payload)

    invalidate_routing_cache()
    st.invalidate_site_traffic_cache()

    return {
        "ok": any("sing-box check: OK" in step for step in results),
        "steps": results,
    }

