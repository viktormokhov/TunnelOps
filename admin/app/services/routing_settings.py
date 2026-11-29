"""Routing settings persistence and traffic scripts."""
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


def _write_traffic_rates(rate_limits: list[dict]) -> None:
    script = tp.build_traffic_rates_script(rate_limits)
    (_common.ADMIN_DIR / "traffic-rates.sh").write_text(script, encoding="utf-8")


def _apply_traffic_rates(rate_limits: list[dict]) -> str:
    script = tp.build_traffic_rates_script(rate_limits)
    _write_traffic_rates(rate_limits)
    container = host_netns_container()
    if not _docker_running(container):
        return f"traffic-rates: skip (нет контейнера {container})"
    try:
        r = subprocess.run(
            ["docker", "exec", "-i", container, "sh"],
            input=script,
            capture_output=True,
            text=True,
            timeout=60,
        )
        if r.returncode != 0:
            err = (r.stderr or r.stdout or "")[:200]
            return f"traffic-rates: {err}"
        count = len(tp.normalize_rate_limits(rate_limits))
        tail = (r.stdout or "").strip().splitlines()
        msg = tail[-1] if tail else f"applied {count}"
        return f"traffic-rates: OK ({msg})"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"traffic-rates: {exc}"


def _apply_disabled_iptables(disabled: list[str]) -> str:
    chain = "TO_CLIENT_DISABLED"
    container = host_netns_container()
    if not _docker_running(container):
        return f"iptables disabled: skip (нет контейнера {container})"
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
        r = subprocess.run(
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


def get_routing_settings(*, include_tunnels: bool = True) -> dict:
    ensure_admin_files()
    routing = rc.read_routing(_common.ADMIN_DIR)
    exits = rc.exits_list(routing)
    if include_tunnels:
        interfaces = [row["interface"] for row in exits if row.get("interface")]
        tunnel_status = et.all_tunnel_statuses(interfaces)
        for row in exits:
            iface = row.get("interface", "")
            row["tunnel_status"] = tunnel_status.get(iface, et.parse_wg_show(iface, ""))
    else:
        for row in exits:
            row["tunnel_status"] = None
    return {
        "default_exit": routing["default_exit"],
        "domain_routes": routing["domain_routes"],
        "ip_cidr_routes": routing.get("ip_cidr_routes", []),
        "exit_colors": routing.get("exit_colors") or {},
        "exits": exits,
        "custom_exits": et.load_routing_tunnels(_common.ADMIN_DIR, routing),
        "route_choices": list(rc.route_choices(routing).values()),
    }


def _merge_custom_exit_tunnels(body: dict) -> dict:
    previous = rc.read_routing(_common.ADMIN_DIR)
    prev_by_id = {row["id"]: row for row in previous.get("custom_exits", [])}
    merged_exits: list[dict] = []
    for item in body.get("custom_exits", []):
        if not isinstance(item, dict):
            continue
        exit_id = str(item.get("id", "")).strip().lower()
        prev = prev_by_id.get(exit_id, {})
        row = dict(item)
        if "tunnel" in item or prev.get("tunnel"):
            tunnel = et.merge_tunnel(item.get("tunnel"), prev.get("tunnel"))
            if tunnel:
                row["tunnel"] = tunnel
            elif "tunnel" in row:
                del row["tunnel"]
        merged_exits.append(row)
    body = dict(body)
    body["custom_exits"] = merged_exits
    return body


def save_routing_settings(body: dict) -> dict:
    ensure_admin_files()
    previous = rc.read_routing(_common.ADMIN_DIR)
    body = _merge_custom_exit_tunnels(body)
    routing = rc.write_routing(_common.ADMIN_DIR, body)
    exit_changed = previous.get("default_exit") != routing.get("default_exit")
    from .apply import apply_changes

    result = apply_changes(nudge_clients=exit_changed)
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

