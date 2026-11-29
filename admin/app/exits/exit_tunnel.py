"""AWG exit tunnel configs for custom exit servers (awg-exit-*.conf)."""

import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config.settings import settings

MARKER_START = "# --- tunnel-ops-exit ---"
MARKER_END = "# --- end tunnel-ops-exit ---"

DEFAULT_OBFUSCATION: dict[str, str | int] = {
    "Jc": 4,
    "Jmin": 10,
    "Jmax": 50,
    "S1": 46,
    "S2": 139,
    "S3": 19,
    "S4": 6,
    "H1": "1697340946-1969664691",
    "H2": "2112865434-2128442019",
    "H3": "2139991600-2141678910",
    "H4": "2145267709-2146802424",
}

KEY_RE = re.compile(r"^[A-Za-z0-9+/]{42,44}={0,2}$")
ENDPOINT_RE = re.compile(
    r"^(?:\[[0-9a-fA-F:]+\]|[\w.-]+):\d{1,5}$"
)
ADDRESS_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}/\d{1,2}$")
MASKED_KEY = "***"


def _run(cmd: list[str], *, input_text: str | None = None, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        input=input_text,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def _docker_exec(args: list[str], *, input_text: str | None = None, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return _run(
        ["docker", "exec", "-i", settings.amnezia_container, *args],
        input_text=input_text,
        timeout=timeout,
    )


def _read_start_sh() -> str:
    r = _docker_exec(["cat", "/opt/amnezia/start.sh"], timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"read start.sh: {(r.stderr or r.stdout)[:200]}")
    return r.stdout


def _host_start_sh_source() -> str | None:
    r = _run([
        "docker", "inspect", settings.amnezia_container, "--format",
        '{{range .Mounts}}{{if eq .Destination "/opt/amnezia/start.sh"}}{{.Source}}{{end}}{{end}}',
    ], timeout=15)
    src = (r.stdout or "").strip()
    return src or None


def _write_start_sh(content: str) -> None:
    host_src = _host_start_sh_source()
    if host_src:
        parent = str(Path(host_src).parent)
        name = Path(host_src).name
        r2 = _run([
            "docker", "run", "--rm", "-i",
            "-v", f"{parent}:/out",
            "alpine:3.20",
            "sh", "-c", f"cat > /out/{name} && chmod 755 /out/{name}",
        ], input_text=content, timeout=60)
        if r2.returncode == 0:
            return
    r = _docker_exec(["tee", "/opt/amnezia/start.sh"], input_text=content, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"write start.sh: {(r.stderr or r.stdout)[:200]}")
def exit_block() -> str:
    return f"""{MARKER_START}
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  [ -f "$_conf" ] && awg-quick down "$_conf" 2>/dev/null || true
done
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  [ -f "$_conf" ] && awg-quick up "$_conf"
done
ip addr add {settings.admin_vip}/32 dev awg0 2>/dev/null || true
for _conf in /opt/amnezia/awg/awg-exit*.conf; do
  _iface=$(basename "$_conf" .conf)
  iptables -C INPUT -i "$_iface" -j ACCEPT 2>/dev/null || iptables -A INPUT -i "$_iface" -j ACCEPT
  iptables -C FORWARD -i "$_iface" -j ACCEPT 2>/dev/null || iptables -A FORWARD -i "$_iface" -j ACCEPT
done
{MARKER_END}"""


def patch_start_sh() -> str:
    text = _read_start_sh()
    block = exit_block()
    if MARKER_START in text:
        before, rest = text.split(MARKER_START, 1)
        if MARKER_END in rest:
            _, after = rest.split(MARKER_END, 1)
        else:
            after = ""
            if "tail -f /dev/null" in rest:
                after = rest[rest.index("tail -f /dev/null") :]
            elif "\n" in rest:
                after = rest[rest.index("\n") :]
        text = before.rstrip() + "\n" + block + after
    elif "tail -f /dev/null" in text:
        text = text.replace("tail -f /dev/null", block + "\ntail -f /dev/null", 1)
    else:
        text = text.rstrip() + "\n" + block + "\n"
    _write_start_sh(text)
    return "start.sh: AWG exit block updated"


def normalize_tunnel(raw: dict[str, Any] | None) -> dict[str, str] | None:
    if not isinstance(raw, dict):
        return None
    endpoint = str(raw.get("endpoint", "")).strip()
    peer_public_key = str(raw.get("peer_public_key", "")).strip()
    private_key = str(raw.get("private_key", "")).strip()
    address = str(raw.get("address", "")).strip() or "10.77.0.2/32"
    if private_key == MASKED_KEY:
        private_key = ""
    if not endpoint or not peer_public_key:
        return None
    if not ENDPOINT_RE.match(endpoint):
        return None
    if not KEY_RE.match(peer_public_key):
        return None
    if private_key and not KEY_RE.match(private_key):
        return None
    if not ADDRESS_RE.match(address):
        return None
    obf = dict(DEFAULT_OBFUSCATION)
    custom_obf = raw.get("obfuscation")
    if isinstance(custom_obf, dict):
        for key, value in custom_obf.items():
            if key in obf and value is not None:
                obf[key] = value
    result = {
        "endpoint": endpoint,
        "peer_public_key": peer_public_key,
        "address": address,
        "obfuscation": {k: str(v) for k, v in obf.items()},
    }
    if private_key:
        result["private_key"] = private_key
    return result


def merge_tunnel(
    incoming: dict[str, Any] | None,
    existing: dict[str, Any] | None,
) -> dict[str, str] | None:
    if incoming is None:
        return normalize_tunnel(existing) if existing else None
    merged = dict(existing or {})
    merged.update(incoming)
    if str(merged.get("private_key", "")).strip() == MASKED_KEY:
        if existing and existing.get("private_key"):
            merged["private_key"] = existing["private_key"]
        else:
            merged["private_key"] = ""
    return normalize_tunnel(merged)


def mask_tunnel(tunnel: dict[str, Any] | None) -> dict[str, Any] | None:
    if not tunnel:
        return None
    masked = dict(tunnel)
    if masked.get("private_key"):
        masked["private_key"] = MASKED_KEY
    return masked


def render_conf(interface: str, tunnel: dict[str, Any]) -> str:
    normalized = normalize_tunnel(tunnel)
    if not normalized or not normalized.get("private_key"):
        raise ValueError(f"{interface}: private_key required")
    obf = normalized.get("obfuscation") or DEFAULT_OBFUSCATION
    lines = [
        f"# Auto-generated by TunnelOps for {interface}",
        "[Interface]",
        f"PrivateKey = {normalized['private_key']}",
        f"Address = {normalized['address']}",
        "Table = off",
    ]
    for key in ("Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4", "H1", "H2", "H3", "H4"):
        if key in obf:
            lines.append(f"{key} = {obf[key]}")
    lines.extend([
        "",
        "[Peer]",
        f"PublicKey = {normalized['peer_public_key']}",
        f"Endpoint = {normalized['endpoint']}",
        "AllowedIPs = 0.0.0.0/0, ::/0",
        "PersistentKeepalive = 25",
        "",
    ])
    return "\n".join(lines)


def write_conf(interface: str, content: str) -> str:
    path = f"/opt/amnezia/awg/{interface}.conf"
    r = _docker_exec(["tee", path], input_text=content, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"write {path}: {(r.stderr or r.stdout)[:200]}")
    _docker_exec(["chmod", "600", path], timeout=15)
    return f"awg conf: {interface}.conf"


def remove_conf(interface: str) -> str | None:
    path = f"/opt/amnezia/awg/{interface}.conf"
    r = _docker_exec(["rm", "-f", path], timeout=15)
    if r.returncode != 0:
        return None
    return f"removed {interface}.conf"


def generate_keypair() -> dict[str, str]:
    r = _docker_exec(
        ["sh", "-c", 'priv=$(awg genkey); pub=$(printf "%s" "$priv" | awg pubkey); echo "$priv|$pub"'],
        timeout=20,
    )
    if r.returncode != 0:
        raise RuntimeError(f"awg genkey failed: {(r.stderr or r.stdout)[:200]}")
    line = (r.stdout or "").strip().splitlines()[-1]
    priv, pub = line.split("|", 1)
    return {"private_key": priv.strip(), "public_key": pub.strip()}


def parse_wg_show(interface: str, text: str) -> dict[str, Any]:
    status: dict[str, Any] = {
        "interface": interface,
        "up": False,
        "healthy": False,
        "handshake_age_sec": None,
        "public_key": "",
        "endpoint": "",
        "latest_handshake": "",
        "transfer_rx": 0,
        "transfer_tx": 0,
    }
    if not text.strip():
        return status
    status["up"] = True
    current = "interface"
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("interface:"):
            continue
        if line.startswith("peer:"):
            current = "peer"
            continue
        if current == "interface":
            if line.startswith("public key:"):
                status["public_key"] = line.split(":", 1)[1].strip()
        elif current == "peer":
            if line.startswith("endpoint:"):
                status["endpoint"] = line.split(":", 1)[1].strip()
            elif line.startswith("latest handshake:"):
                status["latest_handshake"] = line.split(":", 1)[1].strip()
            elif line.startswith("transfer:"):
                parts = line.split(":", 1)[1].strip().split(",")
                for part in parts:
                    part = part.strip()
                    if part.endswith("received"):
                        status["transfer_rx"] = part
                    elif part.endswith("sent"):
                        status["transfer_tx"] = part
    return status


def tunnel_handshake_age_sec(interface: str, *, max_age_sec: int = 180) -> int | None:
    """Seconds since last WG handshake, or None if iface missing / no handshake."""
    r = _docker_exec(["wg", "show", interface, "dump"], timeout=15)
    if r.returncode != 0:
        return None
    lines = [line for line in (r.stdout or "").splitlines() if line.strip()]
    if len(lines) < 2:
        return None
    for line in lines[1:]:
        parts = line.split("\t")
        if len(parts) < 5:
            continue
        try:
            hs = int(parts[4] or 0)
        except ValueError:
            continue
        if hs <= 0:
            return None
        return max(0, int(datetime.now(timezone.utc).timestamp()) - hs)
    return None


def tunnel_is_healthy(interface: str, *, max_age_sec: int = 180) -> bool:
    age = tunnel_handshake_age_sec(interface, max_age_sec=max_age_sec)
    return age is not None and age <= max_age_sec


def refresh_tunnel_handshake(interface: str) -> bool:
    """Probe through an exit AWG iface to refresh WireGuard handshake."""
    r = _docker_exec(
        ["ping", "-c", "1", "-W", "2", "-I", interface, settings.tunnel_probe_target],
        timeout=10,
    )
    return r.returncode == 0


def unhealthy_outbounds_for_routing(
    routing: dict[str, Any],
    *,
    client_exits: dict[str, str] | None = None,
    max_age_sec: int = 180,
) -> set[str]:
    from app.routing import routing_config as rc

    used = rc.used_outbounds_for_routing(routing, client_exits)
    bad: set[str] = set()
    for spec in rc.merged_exits(routing).values():
        iface = spec.get("interface", "")
        outbound = spec.get("outbound", "")
        if not iface or not outbound or outbound not in used:
            continue
        if tunnel_is_healthy(iface, max_age_sec=max_age_sec):
            continue
        refresh_tunnel_handshake(iface)
        if not tunnel_is_healthy(iface, max_age_sec=max_age_sec):
            bad.add(outbound)
    return bad


def tunnel_status(interface: str) -> dict[str, Any]:
    r = _docker_exec(["wg", "show", interface], timeout=15)
    if r.returncode != 0 and "does not exist" in (r.stderr or "").lower():
        status = parse_wg_show(interface, "")
    else:
        status = parse_wg_show(interface, r.stdout or "")
    age = tunnel_handshake_age_sec(interface)
    status["handshake_age_sec"] = age
    status["healthy"] = tunnel_is_healthy(interface)
    return status


def all_tunnel_statuses(interfaces: list[str]) -> dict[str, dict[str, Any]]:
    return {iface: tunnel_status(iface) for iface in interfaces}


def apply_live_tunnels() -> str:
    r = _docker_exec(
        [
            "sh",
            "-c",
            "for _conf in /opt/amnezia/awg/awg-exit*.conf; do "
            '[ -f "$_conf" ] && awg-quick down "$_conf" 2>/dev/null || true; done; '
            "for _conf in /opt/amnezia/awg/awg-exit*.conf; do "
            '[ -f "$_conf" ] && awg-quick up "$_conf"; done',
        ],
        timeout=90,
    )
    if r.returncode != 0:
        return f"awg-quick apply: {(r.stderr or r.stdout)[:120]}"
    return "awg tunnels: OK"


def sync_custom_tunnels(
    custom_exits: list[dict[str, Any]],
    *,
    previous_exits: list[dict[str, Any]] | None = None,
    restart_container: bool = False,
    admin_dir: Path | None = None,
) -> list[str]:
    from app.exits import exit_secrets as es

    steps: list[str] = []
    prev_by_id = {row["id"]: row for row in (previous_exits or []) if row.get("id")}
    current_ids = {row.get("id") for row in custom_exits if row.get("id")}
    removed = [row for row in (previous_exits or []) if row.get("id") not in current_ids]

    for row in removed:
        iface = str(row.get("interface", "")).strip()
        if iface:
            msg = remove_conf(iface)
            if msg:
                steps.append(msg)

    for row in custom_exits:
        tunnel = row.get("tunnel")
        if not isinstance(tunnel, dict):
            continue
        iface = str(row.get("interface", "")).strip()
        exit_id = str(row.get("id") or "").strip()
        if not iface:
            continue
        if admin_dir is not None and exit_id:
            tunnel = es.hydrate_tunnel(admin_dir, exit_id, tunnel) or tunnel
        prev_tun = (prev_by_id.get(row["id"]) or {}).get("tunnel")
        if admin_dir is not None and exit_id and isinstance(prev_tun, dict):
            prev_tun = es.hydrate_tunnel(admin_dir, exit_id, prev_tun) or prev_tun
        merged = merge_tunnel(tunnel, prev_tun if isinstance(prev_tun, dict) else None)
        if not merged or not merged.get("private_key"):
            steps.append(f"{iface}: tunnel skipped (no private key)")
            continue
        try:
            content = render_conf(iface, merged)
            steps.append(write_conf(iface, content))
        except ValueError as exc:
            steps.append(str(exc))

    try:
        steps.append(patch_start_sh())
    except RuntimeError as exc:
        # start.sh may be a RO bind-mount; still bring tunnels up live.
        steps.append(f"start.sh: {exc}")

    if restart_container:
        r = _run(["docker", "restart", settings.amnezia_container], timeout=120)
        steps.append(
            f"restart {settings.amnezia_container}: "
            f"{'OK' if r.returncode == 0 else (r.stderr or r.stdout)[:80]}"
        )
    else:
        steps.append(apply_live_tunnels())

    return steps


def load_routing_tunnels(admin_dir: Path, routing: dict[str, Any]) -> list[dict[str, Any]]:
    """Attach masked tunnel configs to custom exits for API responses."""
    from app.exits import exit_secrets as es

    result = []
    for row in routing.get("custom_exits", []):
        item = dict(row)
        tun = item.get("tunnel")
        if tun:
            sec = es.load_secrets(admin_dir, str(item.get("id") or ""))
            masked = mask_tunnel(tun) or {}
            if sec and sec.get("enter_private_key"):
                masked["private_key"] = MASKED_KEY
            item["tunnel"] = masked
        result.append(item)
    return result