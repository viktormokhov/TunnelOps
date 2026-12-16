"""AWG exit tunnel configs for custom exit servers (awg-exit-*.conf / awgx-*.conf)."""

import base64
import re
import secrets
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config.settings import settings
from app.i18n import t

MARKER_START = "# --- tunnel-ops-exit ---"
MARKER_END = "# --- end tunnel-ops-exit ---"

# Linux IFNAMSIZ=16 (с NUL) → максимум 15 символов в имени iface.
_IFACE_MAX = 15
_EXIT_CONF_GLOB = "/opt/amnezia/awg/awg-exit*.conf /opt/amnezia/awg/awgx-*.conf"


def awg_exit_iface(exit_id: str) -> str:
    """Короткое имя интерфейса enter↔exit (≤15 символов, иначе kernel: Filename too long)."""
    eid = re.sub(r"[^a-z0-9]", "", (exit_id or "").strip().lower()) or "x"
    return f"awgx-{eid}"[:_IFACE_MAX]

# Junk/HPK для AmneziaWG — задаются в UI или через generate_obfuscation().
OBFUSCATION_KEYS = (
    "Jc",
    "Jmin",
    "Jmax",
    "S1",
    "S2",
    "S3",
    "S4",
    "H1",
    "H2",
    "H3",
    "H4",
)
OBFUSCATION_OPTIONAL_KEYS = ("HeaderProtectionKey",)

KEY_RE = re.compile(r"^[A-Za-z0-9+/]{42,44}={0,2}$")
ENDPOINT_RE = re.compile(
    r"^(?:\[[0-9a-fA-F:]+\]|[\w.-]+):\d{1,5}$"
)
ADDRESS_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}/\d{1,2}$")
MASKED_KEY = "***"


def _run(cmd: list[str], *, input_text: str | None = None, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    from app.infra import dockerutil

    return dockerutil.run(cmd, input_text=input_text, timeout=timeout)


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
    import base64

    from app.infra import dockerutil
    from app.infra.dockerutil import agent_sock

    host_src = _host_start_sh_source()
    # docker run needs raw sock; with host-agent пишем на хост allowlist-скриптом.
    if host_src and agent_sock() is None:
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
    if host_src and agent_sock() is not None:
        b64 = base64.b64encode(content.encode("utf-8")).decode("ascii")
        lines = dockerutil.run_script(
            "write-amnezia-start.sh",
            env={"START_SH_B64": b64, "AMNEZIA_START_SH": host_src},
            timeout=30,
        )
        if any("FAIL" in ln for ln in lines):
            raise RuntimeError(f"write start.sh: {'; '.join(lines)[:200]}")
        return
    r = _docker_exec(["tee", "/opt/amnezia/start.sh"], input_text=content, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"write start.sh: {(r.stderr or r.stdout)[:200]}")


def exit_block() -> str:
    return f"""{MARKER_START}
for _conf in {_EXIT_CONF_GLOB}; do
  [ -f "$_conf" ] && awg-quick down "$_conf" 2>/dev/null || true
done
for _conf in {_EXIT_CONF_GLOB}; do
  [ -f "$_conf" ] && awg-quick up "$_conf"
done
ip addr add {settings.admin_vip}/32 dev awg0 2>/dev/null || true
for _conf in {_EXIT_CONF_GLOB}; do
  [ -f "$_conf" ] || continue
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


def _parse_h_range(raw: str) -> tuple[int, int] | None:
    """Разобрать `a-b` (или одно число) в lo/hi включительно."""
    text = str(raw or "").strip()
    if not text:
        return None
    if "-" in text:
        left, right = text.split("-", 1)
        try:
            lo = int(left.strip())
            hi = int(right.strip())
        except ValueError:
            return None
    else:
        try:
            lo = hi = int(text)
        except ValueError:
            return None
    if lo < 0 or hi < 0 or lo > 0xFFFFFFFF or hi > 0xFFFFFFFF or lo > hi:
        return None
    return lo, hi


def h_ranges_overlap(obf: dict[str, Any]) -> bool:
    """True, если H1–H4 пересекаются (awg setconf → Invalid argument)."""
    spans: list[tuple[int, int]] = []
    for key in ("H1", "H2", "H3", "H4"):
        parsed = _parse_h_range(str(obf.get(key) or ""))
        if parsed is None:
            return True
        spans.append(parsed)
    for i, (a0, a1) in enumerate(spans):
        for b0, b1 in spans[i + 1 :]:
            if a0 <= b1 and b0 <= a1:
                return True
    return False


def _four_disjoint_h_ranges() -> list[str]:
    """Четыре непересекающихся H-диапазона в uint32 (иначе userspace setconf падает)."""
    while True:
        cuts = sorted(secrets.randbelow(0xFFFFFFFC) + 2 for _ in range(3))
        if len(set(cuts)) == 3:
            break
    edges = [1, *cuts, 0x100000000]
    ranges = [f"{edges[i]}-{edges[i + 1] - 1}" for i in range(4)]
    secrets.SystemRandom().shuffle(ranges)
    return ranges


def generate_obfuscation(*, with_hpk: bool = True) -> dict[str, str]:
    """Случайные Jc/J*/S*/H* (+ HPK) для AWG enter↔exit."""
    jmin = 10 + secrets.randbelow(41)
    jmax = jmin + 10 + secrets.randbelow(41)
    h1, h2, h3, h4 = _four_disjoint_h_ranges()
    out: dict[str, str] = {
        "Jc": str(3 + secrets.randbelow(8)),
        "Jmin": str(jmin),
        "Jmax": str(jmax),
        "S1": str(15 + secrets.randbelow(120)),
        "S2": str(15 + secrets.randbelow(120)),
        "S3": str(15 + secrets.randbelow(120)),
        "S4": str(15 + secrets.randbelow(120)),
        "H1": h1,
        "H2": h2,
        "H3": h3,
        "H4": h4,
    }
    if with_hpk:
        out["HeaderProtectionKey"] = base64.b64encode(secrets.token_bytes(32)).decode("ascii")
    return out


def normalize_obfuscation(
    raw: dict[str, Any] | None,
    *,
    base: dict[str, Any] | None = None,
) -> dict[str, str]:
    """Слить obfuscation без подстановки хардкод-дефолтов."""
    allowed = {*OBFUSCATION_KEYS, *OBFUSCATION_OPTIONAL_KEYS}
    out: dict[str, str] = {}
    if isinstance(base, dict):
        for key, value in base.items():
            if key not in allowed or value is None:
                continue
            text = str(value).strip()
            if text:
                out[key] = text
    if isinstance(raw, dict):
        for key, value in raw.items():
            if key not in allowed:
                continue
            if value is None:
                continue
            text = str(value).strip()
            if not text:
                if key == "HeaderProtectionKey":
                    out.pop(key, None)
                continue
            out[key] = text
    return out


def require_awg_obfuscation(obf: dict[str, Any] | None) -> dict[str, str]:
    """Проверить полный набор junk-параметров для AWG."""
    normalized = normalize_obfuscation(obf if isinstance(obf, dict) else None)
    missing = [k for k in OBFUSCATION_KEYS if k not in normalized]
    if missing:
        raise ValueError(f"obfuscation incomplete: {', '.join(missing)}")
    for key in ("H1", "H2", "H3", "H4"):
        if _parse_h_range(normalized[key]) is None:
            raise ValueError(f"obfuscation invalid {key}: {normalized[key]!r}")
    if h_ranges_overlap(normalized):
        raise ValueError("obfuscation H1–H4 must be non-overlapping")
    return normalized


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
    custom_obf = raw.get("obfuscation")
    obf = normalize_obfuscation(custom_obf if isinstance(custom_obf, dict) else None)
    result = {
        "endpoint": endpoint,
        "peer_public_key": peer_public_key,
        "address": address,
        "obfuscation": obf,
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
    inc_obf = incoming.get("obfuscation") if isinstance(incoming, dict) else None
    base_obf = existing.get("obfuscation") if isinstance(existing, dict) else None
    merged.update(incoming)
    if str(merged.get("private_key", "")).strip() == MASKED_KEY:
        if existing and existing.get("private_key"):
            merged["private_key"] = existing["private_key"]
        else:
            merged["private_key"] = ""
    if isinstance(inc_obf, dict) or isinstance(base_obf, dict):
        merged["obfuscation"] = normalize_obfuscation(
            inc_obf if isinstance(inc_obf, dict) else None,
            base=base_obf if isinstance(base_obf, dict) else None,
        )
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
        raise ValueError(t("err.private_key", interface=interface))
    obf = normalized.get("obfuscation") or {}
    lines = [
        f"# Auto-generated by TunnelOps for {interface}",
        "[Interface]",
        f"PrivateKey = {normalized['private_key']}",
        f"Address = {normalized['address']}",
        "Table = off",
    ]
    for key in OBFUSCATION_KEYS:
        if key in obf:
            lines.append(f"{key} = {obf[key]}")
    hpk = str(obf.get("HeaderProtectionKey") or "").strip()
    if hpk:
        lines.append(f"HeaderProtectionKey = {hpk}")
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


def read_conf_obfuscation(interface: str) -> dict[str, str]:
    """Junk/HPK из уже лежащего awg-exit*.conf (чтобы sync не затирал HPK)."""
    path = f"/opt/amnezia/awg/{interface}.conf"
    r = _docker_exec(["cat", path], timeout=15)
    if r.returncode != 0 or not (r.stdout or "").strip():
        return {}
    allowed = {*OBFUSCATION_KEYS, *OBFUSCATION_OPTIONAL_KEYS}
    out: dict[str, str] = {}
    in_iface = False
    for raw in (r.stdout or "").splitlines():
        line = raw.strip()
        if line == "[Interface]":
            in_iface = True
            continue
        if in_iface and line.startswith("["):
            break
        if not in_iface or not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip()
        if key in allowed and val:
            out[key] = val
    return out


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


def endpoint_host_port(endpoint: str) -> tuple[str, int] | None:
    """Host/port из `ip:port` или `[ipv6]:port`."""
    raw = (endpoint or "").strip()
    if not raw:
        return None
    if raw.startswith("["):
        m = re.match(r"^\[([^\]]+)\]:(\d{1,5})$", raw)
        if not m:
            return None
        return m.group(1), int(m.group(2))
    host, sep, port_s = raw.rpartition(":")
    if not sep or not host or not port_s.isdigit():
        return None
    port = int(port_s)
    if port < 1 or port > 65535:
        return None
    return host, port


def host_reachable(
    endpoint: str,
    *,
    timeout: float = 2.0,
    tcp_ports: tuple[int, ...] | None = None,
) -> bool | None:
    """Доступность VPS: ICMP, иначе TCP (ssh_port/443/22). None если endpoint пустой."""
    import socket

    parsed = endpoint_host_port(endpoint)
    if not parsed:
        return None
    host, _port = parsed
    wait = max(1, int(timeout))
    try:
        r = subprocess.run(
            ["ping", "-c", "1", "-W", str(wait), host],
            capture_output=True,
            text=True,
            timeout=timeout + 1.5,
        )
        if r.returncode == 0:
            return True
    except (OSError, subprocess.TimeoutExpired):
        pass
    ports: list[int] = []
    for raw in (*(tcp_ports or ()), 443, 22):
        try:
            port = int(raw)
        except (TypeError, ValueError):
            continue
        if port < 1 or port > 65535 or port in ports:
            continue
        ports.append(port)
    for port in ports:
        try:
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            continue
    return False


def _exit_ssh_tcp_ports(row: dict[str, Any]) -> tuple[int, ...]:
    """SSH listen из row/secrets — для host_reachable, если 22 закрыт."""
    candidates: list[Any] = [row.get("ssh_port")]
    ssh = row.get("ssh") if isinstance(row.get("ssh"), dict) else {}
    candidates.append(ssh.get("ssh_port"))
    ports: list[int] = []
    for raw in candidates:
        try:
            port = int(raw)
        except (TypeError, ValueError):
            continue
        if 1 <= port <= 65535 and port not in ports:
            ports.append(port)
    return tuple(ports)


def attach_host_reachability(exits: list[dict[str, Any]]) -> None:
    """Проставить tunnel_status.host_reachable по endpoint (параллельно)."""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    jobs: list[tuple[dict[str, Any], str, tuple[int, ...]]] = []
    for row in exits:
        st = row.get("tunnel_status")
        if not isinstance(st, dict):
            continue
        ep = str(st.get("endpoint") or "").strip()
        if not ep:
            tunnel = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else {}
            ep = str((tunnel or {}).get("endpoint") or "").strip()
        if not ep:
            st["host_reachable"] = None
            continue
        jobs.append((st, ep, _exit_ssh_tcp_ports(row)))
    if not jobs:
        return
    with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as pool:
        futs = {
            pool.submit(host_reachable, ep, tcp_ports=ports): st
            for st, ep, ports in jobs
        }
        for fut in as_completed(futs):
            st = futs[fut]
            try:
                st["host_reachable"] = fut.result()
            except Exception:
                st["host_reachable"] = False


def parse_wg_show(interface: str, text: str) -> dict[str, Any]:
    status: dict[str, Any] = {
        "interface": interface,
        "up": False,
        "healthy": False,
        "handshake_age_sec": None,
        "public_key": "",
        "endpoint": "",
        "latest_handshake": "",
        "host_reachable": None,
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
    admin_dir: Path | None = None,
    include_all: bool = False,
) -> set[str]:
    """Мёртвые exit-outbound; include_all — проверить и неиспользуемые (кандидаты на failover)."""
    from app.exits import exit_vless as ev
    from app.routing import routing_config as rc

    used = rc.used_outbounds_for_routing(routing, client_exits)
    bad: set[str] = set()
    for spec in rc.merged_exits(routing).values():
        outbound = spec.get("outbound", "")
        if not outbound or not (include_all or outbound in used):
            continue
        proto = str(spec.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            raw = spec.get("tunnel") if isinstance(spec.get("tunnel"), dict) else None
            tunnel = ev.normalize_vless_tunnel(raw) if raw else None
            if not tunnel and admin_dir is not None:
                tunnel = ev.tunnel_from_secrets(
                    admin_dir, str(spec.get("id") or ""), raw
                )
            endpoint = str((tunnel or {}).get("endpoint") or "").strip()
            if endpoint and not ev.tcp_endpoint_reachable(endpoint, timeout=2.0):
                bad.add(outbound)
                continue
            # TCP alone is not enough — Reality can RST after accept.
            # If routing.json lost tunnel.endpoint, still probe Clash by outbound tag.
            if not ev.clash_outbound_alive(str(outbound), timeout_ms=4000):
                bad.add(outbound)
            continue
        iface = spec.get("interface", "")
        if not iface:
            continue
        if tunnel_is_healthy(iface, max_age_sec=max_age_sec):
            continue
        refresh_tunnel_handshake(iface)
        if not tunnel_is_healthy(iface, max_age_sec=max_age_sec):
            bad.add(outbound)
    return bad


def tunnel_status(interface: str) -> dict[str, Any]:
    """One docker exec: human show + dump for age/health."""
    if not interface:
        status = parse_wg_show("", "")
        status["healthy"] = False
        return status
    try:
        r = _docker_exec(
            [
                "sh",
                "-c",
                f'echo "__SHOW__"; wg show {interface} 2>/dev/null || true; '
                f'echo "__DUMP__"; wg show {interface} dump 2>/dev/null || true',
            ],
            timeout=8,
        )
    except OSError:
        status = parse_wg_show(interface, "")
        status["healthy"] = False
        return status
    out = r.stdout or ""
    show_text = ""
    dump_text = ""
    if "__DUMP__" in out:
        show_text, dump_text = out.split("__DUMP__", 1)
        show_text = show_text.replace("__SHOW__", "", 1)
    else:
        show_text = out.replace("__SHOW__", "", 1)
    if "does not exist" in (r.stderr or "").lower() and not show_text.strip():
        status = parse_wg_show(interface, "")
    else:
        status = parse_wg_show(interface, show_text)
    age = None
    dump_lines = [line for line in dump_text.splitlines() if line.strip()]
    if len(dump_lines) >= 2:
        for line in dump_lines[1:]:
            parts = line.split("\t")
            if len(parts) < 5:
                continue
            try:
                hs = int(parts[4] or 0)
            except ValueError:
                continue
            if hs > 0:
                age = max(0, int(datetime.now(timezone.utc).timestamp()) - hs)
                break
    status["handshake_age_sec"] = age
    status["healthy"] = age is not None and age <= 180
    return status


def all_tunnel_statuses(interfaces: list[str]) -> dict[str, dict[str, Any]]:
    """Batch all exit ifaces in one docker exec (was N×3 wg show calls)."""
    ifaces = [str(i).strip() for i in interfaces if str(i).strip()]
    if not ifaces:
        return {}
    parts: list[str] = []
    for iface in ifaces:
        # iface names are constrained by INTERFACE_RE upstream; still quote safely.
        safe = iface.replace("'", "")
        parts.append(
            f"echo '__IFACE__:{safe}'; "
            f"echo '__SHOW__'; wg show '{safe}' 2>/dev/null || true; "
            f"echo '__DUMP__'; wg show '{safe}' dump 2>/dev/null || true"
        )
    try:
        r = _docker_exec(["sh", "-c", "; ".join(parts)], timeout=12)
    except OSError:
        # host-agent sock stale / refused — UI must not 500
        return {iface: parse_wg_show(iface, "") for iface in ifaces}
    raw = r.stdout or ""
    chunks = raw.split("__IFACE__:")
    by_iface: dict[str, dict[str, Any]] = {iface: parse_wg_show(iface, "") for iface in ifaces}
    now = int(datetime.now(timezone.utc).timestamp())
    for chunk in chunks:
        chunk = chunk.strip()
        if not chunk:
            continue
        first_nl = chunk.find("\n")
        if first_nl < 0:
            continue
        iface = chunk[:first_nl].strip()
        body = chunk[first_nl + 1 :]
        if iface not in by_iface:
            continue
        show_text = ""
        dump_text = ""
        if "__DUMP__" in body:
            show_text, dump_text = body.split("__DUMP__", 1)
            show_text = show_text.replace("__SHOW__", "", 1)
        else:
            show_text = body.replace("__SHOW__", "", 1)
        status = parse_wg_show(iface, show_text)
        age = None
        dump_lines = [line for line in dump_text.splitlines() if line.strip()]
        if len(dump_lines) >= 2:
            for line in dump_lines[1:]:
                cols = line.split("\t")
                if len(cols) < 5:
                    continue
                try:
                    hs = int(cols[4] or 0)
                except ValueError:
                    continue
                if hs > 0:
                    age = max(0, now - hs)
                    break
        status["handshake_age_sec"] = age
        status["healthy"] = age is not None and age <= 180
        by_iface[iface] = status
    return by_iface


def apply_live_tunnels() -> str:
    r = _docker_exec(
        [
            "sh",
            "-c",
            f"for _conf in {_EXIT_CONF_GLOB}; do "
            '[ -f "$_conf" ] && awg-quick down "$_conf" 2>/dev/null || true; done; '
            f"for _conf in {_EXIT_CONF_GLOB}; do "
            '[ -f "$_conf" ] && awg-quick up "$_conf"; done',
        ],
        timeout=90,
    )
    if r.returncode != 0:
        return f"awg-quick apply: {(r.stderr or r.stdout)[:120]}"
    return "awg tunnels: OK"


def _persist_tunnel_obfuscation(
    admin_dir: Path,
    exit_id: str,
    obfuscation: dict[str, str],
) -> None:
    """Записать вылеченный obfuscation обратно в routing.json."""
    from app.routing import routing_config as rc

    eid = (exit_id or "").strip().lower()
    if not eid or not obfuscation:
        return
    routing = rc.read_routing(admin_dir)
    customs = list(routing.get("custom_exits") or [])
    changed = False
    for i, row in enumerate(customs):
        if str(row.get("id") or "").strip().lower() != eid:
            continue
        item = dict(row)
        tun = dict(item.get("tunnel") or {})
        prev = normalize_obfuscation(tun.get("obfuscation") if isinstance(tun.get("obfuscation"), dict) else None)
        if prev == obfuscation:
            return
        tun["obfuscation"] = dict(obfuscation)
        item["tunnel"] = tun
        customs[i] = item
        changed = True
        break
    if not changed:
        return
    routing = dict(routing)
    routing["custom_exits"] = customs
    rc.write_routing(admin_dir, routing)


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
        proto = str(row.get("protocol") or "").lower()
        iface = str(row.get("interface", "")).strip()
        if iface and proto != "vless-reality":
            msg = remove_conf(iface)
            if msg:
                steps.append(msg)

    for row in custom_exits:
        proto = str(row.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            steps.append(f"{row.get('id')}: vless-reality (sing-box outbound, no awg conf)")
            continue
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
        # routing поверх live: дырки (часто HPK) не затираем пустым obfuscation из JSON
        live_obf = read_conf_obfuscation(iface)
        routed_obf = merged.get("obfuscation") if isinstance(merged.get("obfuscation"), dict) else None
        if live_obf or routed_obf:
            healed = normalize_obfuscation(routed_obf, base=live_obf)
            if healed != (routed_obf or {}):
                merged = dict(merged)
                merged["obfuscation"] = healed
                if admin_dir is not None and exit_id and healed.get("HeaderProtectionKey"):
                    _persist_tunnel_obfuscation(admin_dir, exit_id, healed)
                    steps.append(f"{iface}: obfuscation healed from live conf")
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
    from app.exits import exit_vless as ev

    result = []
    for row in routing.get("custom_exits", []):
        item = dict(row)
        exit_id = str(item.get("id") or "")
        proto = str(item.get("protocol") or "awg").lower()
        tun = item.get("tunnel") if isinstance(item.get("tunnel"), dict) else None
        if proto == "vless-reality":
            tun = ev.tunnel_from_secrets(admin_dir, exit_id, tun) or ev.normalize_vless_tunnel(tun)
            if tun:
                item["tunnel"] = tun
        elif tun:
            sec = es.load_secrets(admin_dir, exit_id)
            masked = mask_tunnel(tun) or {}
            if sec and sec.get("enter_private_key"):
                masked["private_key"] = MASKED_KEY
            item["tunnel"] = masked
        result.append(item)
    return result