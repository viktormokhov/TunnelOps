"""Provision / delete runners for SSH-installed AmneziaWG exit nodes."""

import contextvars
import random
import threading
import time
from pathlib import Path
from typing import Any, Callable

from app.i18n import t
from app.exits import exit_jobs as ej
from app.exits import exit_remote_conf as erc
from app.exits import exit_secrets as es
from app.exits import exit_subnet as esub
from app.exits import exit_tunnel as et
from app.exits import exit_vless as ev
from app.routing import routing_config as rc
from app.config.settings import settings
from app.exits.exit_provision_remote import (
    enter_public_ip,
    remote_configure_exit,
    remote_configure_vless,
    remote_harden_exit,
    remote_install_amnezia,
    remote_install_awg_kernel,
    remote_install_docker,
    remote_install_singbox,
    remote_prepare_awg_userspace,
    remote_system_update,
    remote_teardown,
    ssh_connect_from_secrets,
)

LogFn = Callable[[str], None]

PROVISION_STEPS_AWG: list[tuple[str, str]] = [
    ("ssh_connect", "SSH connect"),
    ("system_update", "System update"),
    ("install_docker", "Install Docker"),
    ("awg_dataplane", "AmneziaWG dataplane"),
    ("install_exit_stack", "Install AmneziaWG container"),
    ("configure_exit", "Configure exit peer"),
    ("harden", "Harden firewall"),
    ("wire_enter", "Wire enter-node tunnel"),
    ("handshake", "Wait for handshake"),
]

PROVISION_STEPS_VLESS: list[tuple[str, str]] = [
    ("ssh_connect", "SSH connect"),
    ("system_update", "System update"),
    ("install_docker", "Install Docker"),
    ("install_exit_stack", "Install sing-box container"),
    ("configure_exit", "Configure VLESS + Reality"),
    ("harden", "Harden firewall"),
    ("wire_enter", "Wire enter-node outbound"),
    ("handshake", "Wait for VLESS readiness"),
]

def _llm_configured(admin_dir: Path) -> bool:
    try:
        from app.routing import secret_store as ss
        creds = ss.resolve_llm_credentials(admin_dir)
        return bool((creds.get("api_key") or "").strip() and (creds.get("api_base") or "").strip())
    except Exception:
        return False

def provision_step_defs(admin_dir: Path, protocol: str = "awg") -> list[tuple[str, str]]:
    proto = (protocol or "awg").strip().lower()
    if proto == "vless-reality":
        steps = list(PROVISION_STEPS_VLESS)
    elif proto == "awg":
        steps = list(PROVISION_STEPS_AWG)
    else:
        # WireGuard: те же шаги, без kernel/userspace dataplane.
        steps = [(sid, label) for sid, label in PROVISION_STEPS_AWG if sid != "awg_dataplane"]
    if _llm_configured(admin_dir):
        steps.append(("advice", "Server recommendations"))
    return steps

PROVISION_STEPS = PROVISION_STEPS_AWG
PROVISION_STEPS_BASE = PROVISION_STEPS_AWG

DELETE_STEPS: list[tuple[str, str]] = [
    ("ssh_connect", "SSH connect"),
    ("remote_teardown", "Remove remote exit"),
    ("enter_teardown", "Remove enter-node tunnel"),
]

# Enter behind NAT / wrong endpoint often never handshakes — fail fast + rollback.
HANDSHAKE_TIMEOUT_SEC = 30
_start_lock = threading.Lock()
# Serializes routing.json read-modify-write + tunnel sync/apply on enter-node.
_enter_lock = threading.Lock()


# --------------------------------------------------------------------------
# validation / helpers
# --------------------------------------------------------------------------

def _resolve_provision_obfuscation(protocol: str, raw: Any) -> dict[str, str]:
    """AWG: obfuscation из UI или generate; WireGuard: пусто."""
    if protocol in ("wireguard", "wg"):
        return {}
    if protocol != "awg":
        return {}
    if isinstance(raw, dict) and raw:
        return et.require_awg_obfuscation(raw)
    return et.generate_obfuscation(with_hpk=True)


def validate_provision_body(body: dict[str, Any]) -> dict[str, Any]:
    exit_id = str(body.get("id", "")).strip().lower()
    if not rc.ID_RE.match(exit_id):
        raise ValueError(t("err.exit_id_slug"))
    if exit_id in rc.builtin_exits():
        raise ValueError(t("err.exit_id_reserved", exit_id=exit_id))
    if str(body.get("os", "")).strip().lower() != "ubuntu":
        raise ValueError(t("err.os_ubuntu"))
    host = str(body.get("ssh_host", "")).strip()
    if not host or any(c.isspace() for c in host):
        raise ValueError(t("err.ssh_host_required"))
    user = str(body.get("ssh_user") or "root").strip()
    try:
        ssh_port = int(body.get("ssh_port") or 22)
    except (TypeError, ValueError):
        raise ValueError(t("err.ssh_port")) from None
    if not 1 <= ssh_port <= 65535:
        raise ValueError(t("err.ssh_port"))
    auth_mode = str(body.get("auth_mode", "")).strip().lower()
    key = (body.get("ssh_private_key") or "").strip() or None
    password = body.get("ssh_password") or None
    if auth_mode == "key":
        if not key:
            raise ValueError(t("err.ssh_key_required"))
        password = None
    elif auth_mode == "password":
        if not password:
            raise ValueError(t("err.ssh_password_required"))
        key = None
    else:
        raise ValueError(t("err.auth_mode"))
    protocol = str(body.get("protocol") or "awg").strip().lower() or "awg"
    if protocol in ("wg",):
        protocol = "wireguard"
    if protocol in ("amneziawg", "amnezia"):
        protocol = "awg"
    allowed_proto = {"awg", "wireguard", "vless-reality"}
    if protocol not in allowed_proto:
        raise ValueError(t("err.protocol", protocol=protocol))
    raw_port = body.get("listen_port")
    if raw_port in (None, ""):
        listen_port = 443 if protocol == "vless-reality" else random.randint(40000, 50000)
    else:
        try:
            listen_port = int(raw_port)
        except (TypeError, ValueError):
            raise ValueError(t("err.listen_port")) from None
        if not 1 <= listen_port <= 65535:
            raise ValueError(t("err.listen_port_range"))
    label = str(body.get("label", "")).strip() or exit_id
    ddns = bool(body.get("ddns"))
    ddns_hostname = str(body.get("ddns_hostname") or "").strip().lower().rstrip(".")
    ddns_provider = str(body.get("ddns_provider") or "duckdns").strip().lower()
    ddns_token = str(body.get("ddns_token") or "").strip() or None
    if ddns:
        from . import exit_ddns as eddns
        ddns_hostname = eddns.normalize_ddns_hostname(ddns_hostname)
        if ddns_provider == "duckdns":
            eddns.duckdns_subdomain(ddns_hostname)
        elif ddns_provider not in ("none", "external"):
            raise ValueError(t("err.ddns_provider"))
    else:
        ddns_hostname = ""
        ddns_token = None
        ddns_provider = "none"
    transport = str(body.get("transport") or "").strip().lower()
    if transport not in ("tcp", "udp"):
        transport = "tcp" if protocol == "vless-reality" else "udp"
    server_name = ""
    dest = ""
    if protocol == "vless-reality":
        server_name = ev.normalize_server_name(body.get("server_name"))
        dest = ev.normalize_dest(str(body.get("dest") or ""), server_name)
    # userspace — дефолт (проще: без PPA/headers; на свежих ядрах модуль часто не встаёт).
    awg_dataplane = str(body.get("awg_dataplane") or "userspace").strip().lower()
    if awg_dataplane in ("go", "userspace-go"):
        awg_dataplane = "userspace"
    if awg_dataplane in ("module", "kmod"):
        awg_dataplane = "kernel"
    if protocol == "awg" and awg_dataplane not in ("userspace", "kernel"):
        raise ValueError(t("err.awg_dataplane"))
    if protocol != "awg":
        awg_dataplane = "userspace"
    route_internal = bool(body.get("route_internal"))
    internal_subnet: str | None = None
    if route_internal and protocol != "vless-reality":
        raw_internal = body.get("internal_subnet")
        if raw_internal in (None, ""):
            raw_internal = settings.vpn_subnet
        try:
            internal_subnet = esub.normalize_internal_subnet(str(raw_internal))
        except ValueError as exc:
            raise ValueError(t("err.internal_subnet")) from exc
        if not internal_subnet:
            raise ValueError(t("err.internal_subnet"))
    return {
        "id": exit_id,
        "label": label,
        "os": "ubuntu",
        "protocol": protocol,
        "transport": transport,
        "ssh_host": host,
        "ssh_port": ssh_port,
        "ssh_user": user,
        "auth_mode": auth_mode,
        "ssh_private_key": key,
        "ssh_password": password,
        "listen_port": listen_port,
        "ddns": ddns,
        "ddns_hostname": ddns_hostname,
        "ddns_provider": ddns_provider,
        "ddns_token": ddns_token,
        "server_name": server_name,
        "dest": dest,
        "color": (str(body.get("color") or "").strip() or "#38bdf8"),
        "flag": (str(body.get("flag") or "").strip().lower()[:2] or ""),
        "obfuscation": _resolve_provision_obfuscation(protocol, body.get("obfuscation")),
        "awg_dataplane": awg_dataplane,
        "route_internal": bool(internal_subnet),
        "internal_subnet": internal_subnet or "",
    }



def _logger(admin_dir: Path, job_id: str) -> LogFn:
    def log(line: str) -> None:
        ej.append_log(admin_dir, job_id, line)

    return log


def _apply() -> None:
    # Imported lazily: services imports a lot and must not be loaded at import time.
    from app import services

    services.apply_changes()


def _endpoint(host: str, port: int) -> str:
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    return f"{host}:{port}"


def _reserved_ns_from_secrets(admin_dir: Path) -> set[int]:
    d = es.secrets_dir(admin_dir)
    out: set[int] = set()
    if d.exists():
        for path in d.glob("*.json"):
            data = es.load_secrets(admin_dir, path.stem) or {}
            if isinstance(data.get("subnet_n"), int):
                out.add(data["subnet_n"])
    return out


def _allocate_n(admin_dir: Path, routing: dict[str, Any]) -> int:
    probe = dict(routing)
    probe["custom_exits"] = list(routing.get("custom_exits") or []) + [
        {"tunnel": {"address": esub.enter_address(n)}}
        for n in _reserved_ns_from_secrets(admin_dir)
    ]
    return esub.allocate_subnet_n(probe)


def _run_steps(
    admin_dir: Path,
    job_id: str,
    steps: list[tuple[str, Callable[[], None]]],
    log: LogFn,
) -> bool:
    for step_id, fn in steps:
        ej.set_step(admin_dir, job_id, step_id, "running")
        try:
            fn()
        except Exception as exc:  # noqa: BLE001 - surfaced to job state
            msg = str(exc)[:400] or exc.__class__.__name__
            log(f"ERROR {step_id}: {msg}")
            ej.set_step(admin_dir, job_id, step_id, "error", msg)
            ej.finish_job(admin_dir, job_id, ok=False, error=f"{step_id}: {msg}")
            return False
        ej.set_step(admin_dir, job_id, step_id, "done")
    ej.finish_job(admin_dir, job_id, ok=True)
    return True


# --------------------------------------------------------------------------
# --------------------------------------------------------------------------
# Enter-node side
# --------------------------------------------------------------------------

def wire_enter(
    *,
    admin_dir: Path,
    exit_id: str,
    label: str,
    secrets: dict[str, Any],
    log: LogFn,
) -> dict[str, Any]:
    proto = str(secrets.get("protocol") or "awg").lower()
    transport = str(secrets.get("transport") or "").strip().lower()
    if transport not in ("tcp", "udp"):
        transport = "tcp" if proto == "vless-reality" else "udp"
    ep_host = str(secrets.get("ddns_hostname") or secrets["ssh_host"]).strip()
    endpoint = _endpoint(ep_host, int(secrets["listen_port"]))

    if proto == "vless-reality":
        tunnel = {
            "endpoint": endpoint,
            "uuid": secrets["uuid"],
            "public_key": secrets["reality_public_key"],
            "short_id": secrets.get("short_id") or "",
            "server_name": secrets.get("server_name") or ev.DEFAULT_SERVER_NAME,
            "dest": secrets.get("dest")
            or ev.normalize_dest("", secrets.get("server_name") or ev.DEFAULT_SERVER_NAME),
            "flow": secrets.get("flow") or ev.DEFAULT_FLOW,
            "ddns": bool(secrets.get("ddns")),
        }
        if secrets.get("ddns_hostname"):
            tunnel["ddns_hostname"] = secrets["ddns_hostname"]
        if secrets.get("ddns_provider"):
            tunnel["ddns_provider"] = secrets["ddns_provider"]
        row = {
            "id": exit_id,
            "label": label,
            "outbound": f"exit-{exit_id}",
            "interface": "",
            "protocol": proto,
            "transport": transport,
            "tunnel": tunnel,
            "color": str(secrets.get("color") or "#38bdf8"),
        }
    else:
        n = int(secrets["subnet_n"])
        if proto in ("wireguard", "wg"):
            obfuscation: dict[str, str] = {}
        else:
            obfuscation = et.require_awg_obfuscation(secrets.get("obfuscation"))
        tunnel = {
            "endpoint": endpoint,
            "peer_public_key": secrets["exit_public_key"],
            "private_key": secrets["enter_private_key"],
            "address": esub.enter_address(n),
            "obfuscation": obfuscation,
            "ddns": bool(secrets.get("ddns")),
        }
        if secrets.get("ddns_hostname"):
            tunnel["ddns_hostname"] = secrets["ddns_hostname"]
        if secrets.get("ddns_provider"):
            tunnel["ddns_provider"] = secrets["ddns_provider"]
        row = {
            "id": exit_id,
            "label": label,
            "outbound": f"exit-{exit_id}",
            "interface": et.awg_exit_iface(exit_id),
            "protocol": proto,
            "transport": transport,
            "tunnel": tunnel,
            "color": str(secrets.get("color") or "#38bdf8"),
        }
    flag = str(secrets.get("flag") or "").strip().lower()
    if len(flag) == 2 and flag.isalpha():
        row["flag"] = flag
    with _enter_lock:
        previous = rc.read_routing(admin_dir)
        routing = dict(previous)
        routing["custom_exits"] = [
            r for r in previous.get("custom_exits", []) if r.get("id") != exit_id
        ] + [row]
        colors = dict(routing.get("exit_colors") or {})
        colors[exit_id] = str(row.get("color") or "#38bdf8")
        routing["exit_colors"] = colors
        flags = dict(routing.get("exit_flags") or {})
        if row.get("flag"):
            flags[exit_id] = str(row["flag"])
        else:
            flags.pop(exit_id, None)
        routing["exit_flags"] = flags
        routing = rc.write_routing(admin_dir, routing)
        for line in et.sync_custom_tunnels(
            routing.get("custom_exits", []),
            previous_exits=previous.get("custom_exits", []),
            restart_container=False,
            admin_dir=admin_dir,
        ):
            log(line)
        _apply()
    return {"ok": True, "interface": row.get("interface") or "", "outbound": row["outbound"]}


def _down_iface(interface: str) -> None:
    if not interface:
        return
    conf = f"/opt/amnezia/awg/{interface}.conf"
    et._docker_exec(
        ["sh", "-c", f"awg-quick down {conf} 2>/dev/null || ip link del {interface} 2>/dev/null || true"],
        timeout=30,
    )


def enter_teardown(*, admin_dir: Path, exit_id: str, log: LogFn) -> None:
    from app.clients import clients_config as cc

    with _enter_lock:
        previous = rc.read_routing(admin_dir)
        rows = list(previous.get("custom_exits") or [])
        prev = next((r for r in rows if r.get("id") == exit_id), None) or {}
        proto = str(prev.get("protocol") or "").lower()
        iface = str(prev.get("interface") or "").strip()
        if proto != "vless-reality":
            if not iface:
                iface = et.awg_exit_iface(exit_id)
            _down_iface(iface)
        remaining = [r for r in rows if r.get("id") != exit_id]
        replacement = rc.pick_exit_id({"custom_exits": remaining, "default_exit": previous.get("default_exit")})
        routing = dict(previous)
        routing["custom_exits"] = remaining
        colors = dict(routing.get("exit_colors") or {})
        if exit_id in colors:
            colors.pop(exit_id, None)
            routing["exit_colors"] = colors
            log(f"exit_colors removed {exit_id}")
        flags = dict(routing.get("exit_flags") or {})
        if exit_id in flags:
            flags.pop(exit_id, None)
            routing["exit_flags"] = flags
            log(f"exit_flags removed {exit_id}")
        if routing.get("default_exit") == exit_id:
            routing["default_exit"] = replacement
            log(f"default_exit {exit_id} -> {replacement}")
        for row in routing.get("domain_routes") or []:
            if row.get("route") == exit_id:
                row["route"] = replacement
        for row in routing.get("ip_cidr_routes") or []:
            if row.get("route") == exit_id:
                row["route"] = replacement
        routing = rc.write_routing(admin_dir, routing)
        clients = cc.read_clients_file(admin_dir)
        changed = False
        new_exits = []
        for item in clients.get("client_exits") or []:
            route = str(item.get("exit", item.get("route", "")) or "").strip().lower()
            if route == exit_id:
                item = dict(item)
                item["exit"] = replacement
                item.pop("route", None)
                changed = True
                log(f"client exit {item.get('vpn_ip')} {exit_id} -> {replacement}")
            new_exits.append(item)
        new_routes = []
        for item in clients.get("client_routes") or []:
            route = str(item.get("route", item.get("exit", "")) or "").strip().lower()
            if route == exit_id:
                item = dict(item)
                item["route"] = replacement
                changed = True
            new_routes.append(item)
        if changed:
            clients["client_exits"] = new_exits
            clients["client_routes"] = new_routes
            cc.write_clients(admin_dir, clients)
        for line in et.sync_custom_tunnels(
            routing.get("custom_exits", []),
            previous_exits=rows,
            restart_container=False,
            admin_dir=admin_dir,
        ):
            log(line)
        _apply()
    es.delete_secrets(admin_dir, exit_id)


def wait_handshake(interface: str, log: LogFn, timeout_sec: int = HANDSHAKE_TIMEOUT_SEC) -> bool:
    deadline = time.monotonic() + max(1, int(timeout_sec))
    log(f"waiting for handshake on {interface} (timeout {timeout_sec}s)…")
    while True:
        if et.tunnel_is_healthy(interface):
            return True
        et.refresh_tunnel_handshake(interface)
        if et.tunnel_is_healthy(interface):
            return True
        left = int(deadline - time.monotonic())
        if left <= 0:
            st = et.tunnel_status(interface)
            log(
                f"handshake timeout after {timeout_sec}s on {interface} "
                f"(endpoint={st.get('endpoint') or '?'} "
                f"tx={st.get('transfer_tx') or 0} rx={st.get('transfer_rx') or 0} "
                f"up={st.get('up')})"
            )
            try:
                raw = et._docker_exec(
                    ["sh", "-c", f"awg show {interface} 2>&1 | head -n 40"],
                    timeout=8,
                )
                snippet = (raw.stdout or raw.stderr or "").strip()
                if snippet:
                    log(f"awg show {interface}:\n{snippet[:800]}")
            except Exception as exc:  # noqa: BLE001 — только диагностика
                log(f"awg show {interface} failed: {exc}")
            return False
        log(f"waiting for handshake on {interface}… ({left}s left)")
        time.sleep(min(2, max(1, left)))


def wait_vless_ready(
    endpoint: str,
    log: LogFn,
    timeout_sec: int = HANDSHAKE_TIMEOUT_SEC,
    *,
    outbound: str | None = None,
) -> bool:
    deadline = time.monotonic() + max(1, int(timeout_sec))
    log(f"waiting for TCP on {endpoint} (timeout {timeout_sec}s)…")
    tcp_ok = False
    while True:
        if ev.tcp_endpoint_reachable(endpoint, timeout=2.5):
            log(f"TCP reachable: {endpoint}")
            tcp_ok = True
            break
        left = int(deadline - time.monotonic())
        if left <= 0:
            log(f"TCP timeout after {timeout_sec}s on {endpoint}")
            return False
        log(f"waiting for TCP on {endpoint}… ({left}s left)")
        time.sleep(min(2, max(1, left)))
    tag = (outbound or "").strip()
    if not tag:
        return tcp_ok
    log(f"probing VLESS via Clash {tag}…")
    while True:
        if ev.clash_outbound_alive(tag, timeout_ms=4000):
            log(f"VLESS ready: {tag}")
            return True
        left = int(deadline - time.monotonic())
        if left <= 0:
            log(f"VLESS probe timeout after {timeout_sec}s on {tag}")
            return False
        log(f"waiting for VLESS {tag}… ({left}s left)")
        time.sleep(min(2, max(1, left)))


# --------------------------------------------------------------------------
# provision
# --------------------------------------------------------------------------

def start_provision_job(admin_dir: Path, body: dict[str, Any], *, background: bool = True) -> dict[str, Any]:
    data = validate_provision_body(body)
    exit_id = data["id"]
    with _start_lock:
        if ej.find_active_job_for_exit(admin_dir, exit_id):
            raise ValueError(t("err.exit_job_active", exit_id=exit_id))
        routing = rc.read_routing(admin_dir)
        if any(r.get("id") == exit_id for r in routing.get("custom_exits", [])):
            raise ValueError(t("err.exit_exists", exit_id=exit_id))
        secrets = {k: v for k, v in data.items() if k not in ("id", "label")}
        secrets["label"] = data["label"]
        secrets["subnet_n"] = _allocate_n(admin_dir, routing)
        es.save_secrets(admin_dir, exit_id, secrets)
        job = ej.create_job(
            admin_dir,
            type="provision",
            exit_id=exit_id,
            step_ids=provision_step_defs(admin_dir, data.get("protocol") or "awg"),
        )
    if background:
        threading.Thread(
            target=contextvars.copy_context().run,
            args=(run_provision, admin_dir, job["id"], exit_id),
            daemon=True,
        ).start()
    else:
        run_provision(admin_dir, job["id"], exit_id)
    return ej.get_job(admin_dir, job["id"]) if not background else job


def run_provision(admin_dir: Path, job_id: str, exit_id: str) -> bool:
    log = _logger(admin_dir, job_id)
    state: dict[str, Any] = {"client": None}

    def secrets() -> dict[str, Any]:
        s = es.load_secrets(admin_dir, exit_id)
        if not s:
            raise RuntimeError("secrets missing")
        return s

    def s_connect() -> None:
        state["client"] = ssh_connect_from_secrets(secrets())

    def s_update() -> None:
        remote_system_update(state["client"], log)

    def s_docker() -> None:
        remote_install_docker(state["client"], log)

    def s_awg_dataplane() -> None:
        s = secrets()
        proto = str(s.get("protocol") or "awg").lower()
        if proto != "awg":
            log("awg dataplane skipped: not awg")
            return
        mode = str(s.get("awg_dataplane") or "userspace").strip().lower()
        if mode == "kernel":
            log("awg dataplane: kernel module")
            remote_install_awg_kernel(state["client"], log)
            return
        log("awg dataplane: userspace")
        remote_prepare_awg_userspace(state["client"], log)

    def s_harden() -> None:
        s = secrets()
        transport = str(s.get("transport") or "").strip().lower()
        if transport not in ("tcp", "udp"):
            transport = "tcp" if str(s.get("protocol") or "").lower() == "vless-reality" else "udp"
        remote_harden_exit(
            state["client"],
            listen_port=int(s["listen_port"]),
            enter_ip=enter_public_ip(),
            log=log,
            transport=transport,
            ssh_port=int(s.get("ssh_port") or 22),
        )

    def s_install_stack() -> None:
        s = secrets()
        proto = str(s.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            remote_install_singbox(state["client"], exit_id, settings.exit_singbox_image, log)
        else:
            remote_install_amnezia(state["client"], exit_id, settings.exit_awg_image, log)

    def _setup_ddns(s: dict[str, Any]) -> None:
        if s.get("ddns") and s.get("ddns_provider") == "duckdns" and s.get("ddns_token"):
            from . import exit_ddns as eddns
            eddns.remote_setup_duckdns(
                state["client"],
                hostname=str(s["ddns_hostname"]),
                token=str(s["ddns_token"]),
                log=log,
            )

    def s_configure() -> None:
        s = secrets()
        proto = str(s.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            sb_bin = str(Path(settings.sing_box_dir) / "sing-box")
            kp = ev.generate_reality_keypair(sing_box_bin=sb_bin)
            uuid_s = ev.generate_uuid()
            short_id = ev.generate_short_id()
            server_name = ev.normalize_server_name(s.get("server_name"))
            dest = ev.normalize_dest(str(s.get("dest") or ""), server_name)
            s.update(
                uuid=uuid_s,
                reality_private_key=kp["private_key"],
                reality_public_key=kp["public_key"],
                short_id=short_id,
                server_name=server_name,
                dest=dest,
                flow=ev.DEFAULT_FLOW,
            )
            es.save_secrets(admin_dir, exit_id, s)
            conf = ev.render_remote_config_text(
                listen_port=int(s["listen_port"]),
                uuid_s=uuid_s,
                private_key=kp["private_key"],
                short_id=short_id,
                server_name=server_name,
                dest=dest,
                flow=ev.DEFAULT_FLOW,
            )
            remote_configure_vless(
                client=state["client"],
                exit_id=exit_id,
                image=settings.exit_singbox_image,
                config_text=conf,
                listen_port=int(s["listen_port"]),
                log=log,
            )
            _setup_ddns(s)
            return

        n = int(s["subnet_n"])
        exit_kp = et.generate_keypair()
        enter_kp = et.generate_keypair()
        if proto in ("wireguard", "wg"):
            obfuscation: dict[str, str] = {}
        else:
            obfuscation = et.require_awg_obfuscation(s.get("obfuscation"))
            if not s.get("obfuscation"):
                s["obfuscation"] = obfuscation
        s.update(
            exit_private_key=exit_kp["private_key"],
            exit_public_key=exit_kp["public_key"],
            enter_private_key=enter_kp["private_key"],
            enter_public_key=enter_kp["public_key"],
            obfuscation=obfuscation,
        )
        es.save_secrets(admin_dir, exit_id, s)
        internal = esub.normalize_internal_subnet(s.get("internal_subnet")) if s.get("route_internal") else None
        conf = erc.render_exit_server_conf(
            private_key=s["exit_private_key"],
            address=esub.exit_address(n),
            listen_port=int(s["listen_port"]),
            peer_public_key=s["enter_public_key"],
            peer_allowed_ips=esub.peer_allowed_ips(n, internal),
            obfuscation=obfuscation,
        )
        remote_configure_exit(
            client=state["client"],
            exit_id=exit_id,
            image=settings.exit_awg_image,
            conf_text=conf,
            listen_port=int(s["listen_port"]),
            log=log,
            internal_subnet=internal,
        )
        _setup_ddns(s)

    def s_wire() -> None:
        s = secrets()
        wire_enter(admin_dir=admin_dir, exit_id=exit_id, label=s.get("label") or exit_id, secrets=s, log=log)

    def _rollback_failed_ready(reason: str) -> None:
        log(f"{reason} — rolling back enter-node (and remote if reachable)")
        # Snapshot secrets before enter_teardown deletes them (needed for remote SSH).
        snap = es.load_secrets(admin_dir, exit_id) or {}
        try:
            enter_teardown(admin_dir=admin_dir, exit_id=exit_id, log=log)
        except Exception as exc:  # noqa: BLE001
            log(f"enter rollback error: {exc}")
        client = state.get("client")
        if client is not None and snap:
            try:
                transport = str(snap.get("transport") or "").strip().lower()
                if transport not in ("tcp", "udp"):
                    transport = (
                        "tcp"
                        if str(snap.get("protocol") or "").lower() == "vless-reality"
                        else "udp"
                    )
                remote_teardown(
                    client,
                    exit_id,
                    int(snap.get("listen_port") or 0) or None,
                    log,
                    transport=transport,
                    awg_dataplane=str(snap.get("awg_dataplane") or ""),
                )
            except Exception as exc:  # noqa: BLE001
                log(f"remote rollback error: {exc}")
        elif not snap:
            log("remote rollback skipped: secrets missing")

    def s_handshake() -> None:
        s = secrets()
        proto = str(s.get("protocol") or "awg").lower()
        ep_host = str(s.get("ddns_hostname") or s["ssh_host"]).strip()
        endpoint = _endpoint(ep_host, int(s["listen_port"]))
        if proto == "vless-reality":
            outbound = f"exit-{exit_id}"
            if wait_vless_ready(endpoint, log, outbound=outbound):
                return
            _rollback_failed_ready("VLESS check failed")
            raise RuntimeError(
                t(
                    "exit.vless_handshake",
                    endpoint=endpoint,
                    outbound=outbound,
                    sec=HANDSHAKE_TIMEOUT_SEC,
                )
            )
        log(f"handshake endpoint {endpoint} (enter {enter_public_ip()})")
        if wait_handshake(et.awg_exit_iface(exit_id), log):
            return
        _rollback_failed_ready("handshake failed")
        raise RuntimeError(t("exit.awg_handshake", sec=HANDSHAKE_TIMEOUT_SEC))

    def s_advice() -> None:
        from . import exit_advice as ea
        if not _llm_configured(admin_dir):
            log("advice skipped: LLM not configured")
            return
        client = state.get("client")
        if client is None:
            log("advice skipped: no SSH client")
            return
        try:
            s = secrets()
            facts = ea.collect_facts(client)
            rec = ea.build_recommendations(
                facts=facts,
                exit_id=exit_id,
                listen_port=int(s.get("listen_port") or 0) or None,
                admin_dir=admin_dir,
            )
            if rec.get("source") != "llm":
                log(f"advice skipped: LLM unavailable ({rec.get('warning') or rec.get('source')})")
                return
            ej.patch_job(admin_dir, job_id, recommendations=rec)
            log(f"recommendations ready (llm, {len(rec.get('items') or [])} items)")
        except Exception as exc:  # noqa: BLE001
            log(f"advice skipped: {exc}")

    wired = {"ok": False}

    def s_wire_tracked() -> None:
        s_wire()
        wired["ok"] = True

    try:
        proto = str((es.load_secrets(admin_dir, exit_id) or {}).get("protocol") or "awg").lower()
        step_fns: list[tuple[str, Any]] = [
            ("ssh_connect", s_connect),
            ("system_update", s_update),
            ("install_docker", s_docker),
        ]
        if proto == "awg":
            step_fns.append(("awg_dataplane", s_awg_dataplane))
        step_fns.extend(
            [
                ("install_exit_stack", s_install_stack),
                ("configure_exit", s_configure),
                ("harden", s_harden),
                ("wire_enter", s_wire_tracked),
                ("handshake", s_handshake),
            ]
        )
        if _llm_configured(admin_dir):
            step_fns.append(("advice", s_advice))
        ok = _run_steps(admin_dir, job_id, step_fns, log)

        if not ok and not wired["ok"]:
            try:
                es.delete_secrets(admin_dir, exit_id)
            except Exception:  # noqa: BLE001
                pass
        return ok
    finally:
        client = state["client"]
        if client is not None:
            try:
                client.close()
            except Exception:  # noqa: BLE001
                pass


# --------------------------------------------------------------------------
# delete
# --------------------------------------------------------------------------

def start_delete_job(admin_dir: Path, exit_id: str, *, background: bool = True) -> dict[str, Any]:
    exit_id = str(exit_id).strip().lower()
    if not rc.ID_RE.match(exit_id):
        raise ValueError(t("err.exit_id_invalid"))
    with _start_lock:
        if ej.find_active_job_for_exit(admin_dir, exit_id):
            raise ValueError(t("err.exit_job_active", exit_id=exit_id))
        routing = rc.read_routing(admin_dir)
        in_routing = any(r.get("id") == exit_id for r in routing.get("custom_exits", []))
        if not in_routing and es.load_secrets(admin_dir, exit_id) is None:
            raise ValueError(t("err.exit_not_found", exit_id=exit_id))
        steps = DELETE_STEPS if es.load_secrets(admin_dir, exit_id) else [("enter_teardown", "Remove enter-node tunnel")]
        job = ej.create_job(admin_dir, type="delete", exit_id=exit_id, step_ids=steps)
    if background:
        threading.Thread(
            target=contextvars.copy_context().run,
            args=(run_delete, admin_dir, job["id"], exit_id),
            daemon=True,
        ).start()
    else:
        run_delete(admin_dir, job["id"], exit_id)
    return ej.get_job(admin_dir, job["id"]) if not background else job


def run_delete(admin_dir: Path, job_id: str, exit_id: str) -> bool:
    log = _logger(admin_dir, job_id)
    state: dict[str, Any] = {"client": None, "secrets": None}
    secrets = es.load_secrets(admin_dir, exit_id)

    def s_connect() -> None:
        s = es.load_secrets(admin_dir, exit_id)
        if not s:
            raise RuntimeError("secrets missing; cannot SSH to remote")
        state["secrets"] = s
        state["client"] = ssh_connect_from_secrets(s)

    def s_remote() -> None:
        s = state["secrets"] or {}
        transport = str(s.get("transport") or "").strip().lower()
        if transport not in ("tcp", "udp"):
            transport = (
                "tcp" if str(s.get("protocol") or "").lower() == "vless-reality" else "udp"
            )
        remote_teardown(
            state["client"],
            exit_id,
            s.get("listen_port"),
            log,
            transport=transport,
            awg_dataplane=str(s.get("awg_dataplane") or ""),
        )

    def s_enter() -> None:
        enter_teardown(admin_dir=admin_dir, exit_id=exit_id, log=log)
    steps: list[tuple[str, Any]] = []
    if secrets:
        steps.extend([
            ("ssh_connect", s_connect),
            ("remote_teardown", s_remote),
        ])
    else:
        log("no SSH secrets — local enter-node teardown only")
    steps.append(("enter_teardown", s_enter))

    try:
        return _run_steps(admin_dir, job_id, steps, log)
    finally:
        client = state["client"]
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


