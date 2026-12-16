"""Routing settings persistence and traffic scripts."""

from app.infra import dockerutil
import subprocess

from app.config.settings import settings
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc
from app.traffic import traffic_policy as tp

from . import _common
from ._common import ensure_admin_files
from .singbox_util import _docker_running, host_netns_container

def _write_traffic_policy(blocks: list[dict], disabled: list[str] | None = None) -> None:
    lines = tp.disabled_policy_lines(disabled or [])
    lines.extend(tp.ndpi_policy_lines(blocks))
    path = _common.ADMIN_DIR / "traffic-blocks.iptables"
    body = "# auto-generated from TunnelOps (disabled clients + nDPI blocks)\n"
    body += "\n".join(lines) + ("\n" if lines else "")
    path.write_text(body, encoding="utf-8")


def _enrich_rate_limits_for_vless(rate_limits: list[dict]) -> list[dict]:
    """VLESS has no awg0 peer: shape by current public IP on the egress iface."""
    try:
        from app.clients import vless_clients as vc

        vc._LIVE_AT = 0.0
        presence = vc.live_presence_map(_common.ADMIN_DIR)
        vless_by_ip = {
            str(row.get("vpn_ip") or "").strip(): str(row.get("id") or "")
            for row in vc.read_clients(_common.ADMIN_DIR)
            if str(row.get("vpn_ip") or "").strip()
        }
    except Exception:
        presence = {}
        vless_by_ip = {}
    out: list[dict] = []
    for row in rate_limits or []:
        if not isinstance(row, dict):
            continue
        item = dict(row)
        vip = str(item.get("vpn_ip") or "").strip()
        cid = vless_by_ip.get(vip)
        if cid:
            rip = str((presence.get(cid) or {}).get("real_ip") or "").strip()
            if rip:
                # tc filters use match_ip; keep vpn_ip as the UI/storage key.
                item["match_ip"] = rip
        out.append(item)
    return out


def _default_mark_iface(container: str) -> str:
    try:
        r = dockerutil.run(
            ["docker", "exec", container, "sh", "-c", "ip -4 route show default | awk '{print $5; exit}'"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        iface = (r.stdout or "").strip()
        if iface and iface != "awg0":
            return iface
    except (OSError, subprocess.TimeoutExpired):
        pass
    return "eth0"


def _write_traffic_rates(rate_limits: list[dict]) -> None:
    enriched = _enrich_rate_limits_for_vless(rate_limits)
    script = tp.build_traffic_rates_script(enriched, mark_iface="eth0")
    (_common.ADMIN_DIR / "traffic-rates.sh").write_text(script, encoding="utf-8")


def _apply_traffic_rates(rate_limits: list[dict]) -> str:
    enriched = _enrich_rate_limits_for_vless(rate_limits)
    container = host_netns_container()
    mark_iface = _default_mark_iface(container) if _docker_running(container) else "eth0"
    script = tp.build_traffic_rates_script(enriched, mark_iface=mark_iface)
    (_common.ADMIN_DIR / "traffic-rates.sh").write_text(script, encoding="utf-8")
    if not _docker_running(container):
        return f"traffic-rates: skip (no container {container})"
    try:
        r = dockerutil.run(
            ["docker", "exec", "-i", container, "sh"],
            input=script,
            capture_output=True,
            text=True,
            timeout=60,
        )
        if r.returncode != 0:
            err = (r.stderr or r.stdout or "")[:200]
            return f"traffic-rates: {err}"
        count = len(tp.normalize_rate_limits(enriched))
        tail = (r.stdout or "").strip().splitlines()
        msg = tail[-1] if tail else f"applied {count}"
        return f"traffic-rates: OK ({msg})"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"traffic-rates: {exc}"


def _apply_disabled_iptables(disabled: list[str]) -> str:
    chain = "TO_CLIENT_DISABLED"
    container = host_netns_container()
    if not _docker_running(container):
        return f"iptables disabled: skip (no container {container})"
    script = (
        f"iptables -N {chain} 2>/dev/null || iptables -F {chain}; "
        f"iptables -D FORWARD -j {chain} 2>/dev/null || true; "
        f"iptables -I FORWARD 1 -j {chain}; "
        + " ".join(
            f"iptables -A {chain} -i awg0 -s {ip}/32 -j DROP;"
            for ip in tp.normalize_disabled(disabled)
        )
    )
    try:
        r = dockerutil.run(
            ["docker", "exec", container, "sh", "-c", script],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if r.returncode != 0:
            return f"iptables disabled: {r.stderr[:120]}"
        count = len(tp.normalize_disabled(disabled))
        return f"iptables disabled: OK ({count})"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"iptables disabled: {exc}"


def _ensure_vless_tunnel(row: dict) -> dict | None:
    """Attach a usable VLESS tunnel on the row (routing.json and/or secrets)."""
    from app.exits import exit_vless as ev

    proto = str(row.get("protocol") or "awg").lower()
    if proto != "vless-reality":
        return row.get("tunnel") if isinstance(row.get("tunnel"), dict) else None
    exit_id = str(row.get("id") or "").strip()
    raw = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else None
    tunnel = ev.normalize_vless_tunnel(raw) if raw else None
    if not tunnel and exit_id:
        tunnel = ev.tunnel_from_secrets(_common.ADMIN_DIR, exit_id, raw)
    if tunnel:
        row["tunnel"] = tunnel
    return tunnel


def _vless_tunnel_status(row: dict, *, unhealthy: set[str] | None = None) -> dict:
    from app.exits import exit_vless as ev

    tunnel = _ensure_vless_tunnel(row) or {}
    endpoint = str(tunnel.get("endpoint") or "")
    outbound = str(row.get("outbound") or "")
    if not endpoint and not outbound:
        healthy = False
    elif unhealthy is not None:
        # No endpoint in routing → still trust Clash for the outbound tag.
        healthy = bool(outbound) and outbound not in unhealthy
        if healthy and not endpoint:
            # Probe path may have skipped this exit (no endpoint); confirm live.
            healthy = ev.clash_outbound_alive(outbound, timeout_ms=4000)
    else:
        healthy = ev.clash_outbound_alive(outbound, timeout_ms=4000) if outbound else False
    return {
        "up": healthy,
        "healthy": healthy,
        # Без фейкового "ok" — UI рисует возраст / down из healthy + age.
        "latest_handshake": "",
        "endpoint": endpoint,
        "handshake_age_sec": 0 if healthy else None,
        "host_reachable": None,
    }


def get_routing_settings(*, include_tunnels: bool = True) -> dict:
    ensure_admin_files()
    routing = rc.read_routing(_common.ADMIN_DIR)
    from app.exits import exit_secrets as es
    from app.services.exits_ops import attach_exit_link_meta

    # Подтянуть флаги из secrets, если routing.exit_flags опустел.
    flags = dict(routing.get("exit_flags") or {})
    flags_dirty = False
    for row in routing.get("custom_exits") or []:
        if not isinstance(row, dict):
            continue
        eid = str(row.get("id") or "").strip().lower()
        if not eid or (len(str(flags.get(eid) or "")) == 2):
            continue
        f = str(row.get("flag") or "").strip().lower()
        if len(f) != 2 or not f.isalpha():
            sec = es.load_secrets(_common.ADMIN_DIR, eid) or {}
            f = str(sec.get("flag") or "").strip().lower()
        if len(f) == 2 and f.isalpha():
            flags[eid] = f
            flags_dirty = True
    if flags_dirty:
        routing = dict(routing)
        routing["exit_flags"] = flags
        for row in routing.get("custom_exits") or []:
            if isinstance(row, dict) and row.get("id") in flags:
                row["flag"] = flags[str(row["id"])]
        rc.write_routing(_common.ADMIN_DIR, routing)
        routing = rc.read_routing(_common.ADMIN_DIR)

    exits = rc.exits_list(routing)
    for row in exits:
        _ensure_vless_tunnel(row)
        attach_exit_link_meta(row)
    if include_tunnels:
        interfaces = [row["interface"] for row in exits if row.get("interface")]
        tunnel_status = et.all_tunnel_statuses(interfaces)
        unhealthy = et.unhealthy_outbounds_for_routing(routing, admin_dir=_common.ADMIN_DIR)
        for row in exits:
            proto = str(row.get("protocol") or "awg").lower()
            if proto == "vless-reality":
                row["tunnel_status"] = _vless_tunnel_status(row, unhealthy=unhealthy)
                continue
            iface = row.get("interface", "")
            row["tunnel_status"] = tunnel_status.get(iface, et.parse_wg_show(iface, ""))
        et.attach_host_reachability(exits)
    else:
        # light=1 skips AWG docker probes, but VLESS must still show real status
        for row in exits:
            proto = str(row.get("protocol") or "awg").lower()
            if proto == "vless-reality":
                row["tunnel_status"] = _vless_tunnel_status(row, unhealthy=None)
            else:
                row["tunnel_status"] = None
    enter_cc = ""
    try:
        from app.exits.exit_provision_remote import enter_public_ip
        from app.traffic import dest_geo as dg

        eip = enter_public_ip()
        if eip:
            geo = dg.enrich_ips(_common.ADMIN_DIR, [eip])
            enter_cc = str((geo.get(eip) or {}).get("country_code") or "").strip().lower()
            if len(enter_cc) != 2 or not enter_cc.isalpha():
                enter_cc = ""
    except Exception:
        enter_cc = ""
    choices = list(rc.route_choices(routing).values())
    if enter_cc:
        for choice in choices:
            if str(choice.get("id") or "").lower() == "direct":
                choice["flag"] = enter_cc
                break
    return {
        "default_exit": routing["default_exit"],
        "domain_routes": routing["domain_routes"],
        "ip_cidr_routes": routing.get("ip_cidr_routes", []),
        "exit_colors": routing.get("exit_colors") or {},
        "exit_flags": routing.get("exit_flags") or {},
        "enter_country_code": enter_cc,
        "fail_closed": rc.fail_closed_enabled(routing),
        "dpi_bypass": routing.get("dpi_bypass") or {},
        "exits": exits,
        "custom_exits": et.load_routing_tunnels(_common.ADMIN_DIR, routing),
        "route_choices": choices,
    }


def _merge_custom_exit_tunnels(body: dict) -> dict:
    from app.exits import exit_vless as ev

    previous = rc.read_routing(_common.ADMIN_DIR)
    prev_by_id = {row["id"]: row for row in previous.get("custom_exits", [])}
    merged_exits: list[dict] = []
    for item in body.get("custom_exits", []):
        if not isinstance(item, dict):
            continue
        exit_id = str(item.get("id", "")).strip().lower()
        prev = prev_by_id.get(exit_id, {})
        row = dict(item)
        proto = str(row.get("protocol") or prev.get("protocol") or "awg").lower()
        prev_tun = prev.get("tunnel") if isinstance(prev.get("tunnel"), dict) else None
        inc_tun = item.get("tunnel") if isinstance(item.get("tunnel"), dict) else None
        if proto == "vless-reality":
            tunnel = None
            if inc_tun is not None or prev_tun is not None:
                tunnel = ev.merge_vless_tunnel(inc_tun, prev_tun)
            if not tunnel and exit_id:
                tunnel = ev.tunnel_from_secrets(_common.ADMIN_DIR, exit_id, inc_tun or prev_tun)
            if tunnel:
                row["tunnel"] = tunnel
            elif prev_tun:
                # Never drop a working VLESS tunnel on UI save/color edits.
                row["tunnel"] = prev_tun
            elif "tunnel" in row:
                del row["tunnel"]
        elif "tunnel" in item or prev_tun:
            tunnel = et.merge_tunnel(inc_tun, prev_tun)
            if tunnel:
                row["tunnel"] = tunnel
            elif prev_tun:
                row["tunnel"] = prev_tun
            elif "tunnel" in row:
                del row["tunnel"]
        merged_exits.append(row)
    body = dict(body)
    body["custom_exits"] = merged_exits
    return body


def save_routing_settings(body: dict) -> dict:
    ensure_admin_files()
    previous = rc.read_routing(_common.ADMIN_DIR)
    body = dict(body or {})
    if "fail_closed" not in body:
        body["fail_closed"] = rc.fail_closed_enabled(previous)
    if "dpi_bypass" not in body:
        body["dpi_bypass"] = previous.get("dpi_bypass") or {}
    body = _merge_custom_exit_tunnels(body)
    routing = rc.write_routing(_common.ADMIN_DIR, body)
    exit_changed = previous.get("default_exit") != routing.get("default_exit")
    from .apply import apply_changes

    probe_health = bool(body.get("probe_health", True))
    result = apply_changes(nudge_clients=exit_changed, probe_health=probe_health)
    tunnel_steps: list[str] = []
    if probe_health:
        tunnel_steps = et.sync_custom_tunnels(
            routing.get("custom_exits", []),
            previous_exits=previous.get("custom_exits", []),
            restart_container=False,
            admin_dir=_common.ADMIN_DIR,
        )
    result["steps"] = (result.get("steps") or []) + tunnel_steps
    masked = dict(routing)
    masked["custom_exits"] = et.load_routing_tunnels(_common.ADMIN_DIR, routing)
    result["routing"] = masked
    return result


def generate_tunnel_keys() -> dict:
    return et.generate_keypair()


def generate_tunnel_obfuscation() -> dict:
    """Случайные AWG junk/HPK для UI провижининга и правки подключения."""
    return {"obfuscation": et.generate_obfuscation(with_hpk=True)}

