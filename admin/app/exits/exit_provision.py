"""Provision / delete runners for SSH-installed AmneziaWG exit nodes."""

import contextvars
import random
import shlex
import threading
import time
from pathlib import Path
from typing import Any, Callable

from app.i18n import t
from app.exits import exit_jobs as ej
from app.exits import exit_remote_conf as erc
from app.exits import exit_secrets as es
from app.exits import exit_ssh
from app.exits import exit_subnet as esub
from app.exits import exit_tunnel as et
from app.exits import exit_vless as ev
from app.routing import routing_config as rc
from app.config.settings import settings

LogFn = Callable[[str], None]

PROVISION_STEPS_AWG: list[tuple[str, str]] = [
    ("ssh_connect", "SSH connect"),
    ("system_update", "System update"),
    ("install_docker", "Install Docker"),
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
    steps = list(PROVISION_STEPS_VLESS if proto == "vless-reality" else PROVISION_STEPS_AWG)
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
CLIENT_SUBNET = settings.vpn_subnet
_start_lock = threading.Lock()
# Serializes routing.json read-modify-write + tunnel sync/apply on enter-node.
_enter_lock = threading.Lock()


# --------------------------------------------------------------------------
# validation / helpers
# --------------------------------------------------------------------------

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
# remote operations (Ubuntu over SSH)
# --------------------------------------------------------------------------

def ssh_connect_from_secrets(secrets: dict[str, Any]):
    return exit_ssh.connect(
        host=secrets["ssh_host"],
        port=int(secrets.get("ssh_port") or 22),
        username=secrets.get("ssh_user") or "root",
        auth_mode=secrets["auth_mode"],
        private_key=secrets.get("ssh_private_key"),
        password=secrets.get("ssh_password"),
    )


SYSTEM_UPDATE_SCRIPT = """set -e
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
test "$ID" = ubuntu
apt-get -o DPkg::Lock::Timeout=300 update -y
apt-get -o DPkg::Lock::Timeout=300 -y \\
  -o Dpkg::Options::=--force-confdef \\
  -o Dpkg::Options::=--force-confold upgrade
"""

DOCKER_SCRIPT = """set -e
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
test "$ID" = ubuntu
apt-get -o DPkg::Lock::Timeout=300 update -y
apt-get -o DPkg::Lock::Timeout=300 install -y docker.io fail2ban
systemctl enable --now docker
systemctl enable --now fail2ban || true
docker --version
"""

def remote_system_update(client, log: LogFn) -> None:
    exit_ssh.exec_checked(client, SYSTEM_UPDATE_SCRIPT, log=log, timeout=1800)


def remote_install_docker(client, log: LogFn) -> None:
    exit_ssh.exec_checked(client, DOCKER_SCRIPT, log=log, timeout=900)


def _looks_like_ipv4(value: str) -> bool:
    return value.count(".") == 3 and all(part.isdigit() for part in value.split("."))


def enter_public_ip() -> str:
    configured = (getattr(settings, "enter_public_ip", "") or "").strip()
    if _looks_like_ipv4(configured):
        return configured
    try:
        from app.protocols import protocols_config as pc
        from pathlib import Path

        admin = Path(settings.sing_box_dir) / "admin"
        for key in ("amnezia", "wireguard"):
            host = (pc.inbound(admin, key).get("endpoint_host") or "").strip()
            if _looks_like_ipv4(host):
                return host
    except Exception:
        pass
    import subprocess
    try:
        r = subprocess.run(["curl", "-4", "-fsS", "--max-time", "5", "https://ifconfig.me"],
                           capture_output=True, text=True, timeout=10)
        ip = (r.stdout or "").strip()
        if _looks_like_ipv4(ip):
            return ip
    except Exception:
        pass
    raise RuntimeError(t("err.enter_public_ip"))

def _container(exit_id: str) -> str:
    return f"exit-{exit_id}"


def _data_dir(exit_id: str) -> str:
    return f"/opt/tunnel-ops/exit/{exit_id}"


def _also_remove_containers(exit_id: str) -> list[str]:
    return [f"exit-{exit_id}"]


def _also_remove_data_dirs(exit_id: str) -> list[str]:
    return [f"/opt/tunnel-ops/exit/{exit_id}"]


def remote_install_amnezia(client, exit_id: str, image: str, log: LogFn) -> None:
    # Data dir + image only; the container is (re)created in remote_configure_exit
    # because the published UDP port is part of `docker run`.
    d = _data_dir(exit_id)
    script = f"set -e\nmkdir -p {d}\ndocker pull {shlex.quote(image)}\n"
    exit_ssh.exec_checked(client, script, log=log, timeout=900)


def remote_install_singbox(client, exit_id: str, image: str, log: LogFn) -> None:
    d = _data_dir(exit_id)
    script = f"set -e\nmkdir -p {d}\ndocker pull {shlex.quote(image)}\n"
    exit_ssh.exec_checked(client, script, log=log, timeout=900)


EXIT_START_SCRIPT = f"""#!/bin/sh
# Container entrypoint (mounted at /cfg/start.sh). Idempotent: runs on every container start.
set -e
awg-quick up /cfg/awg-exit.conf
sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
ip route replace {CLIENT_SUBNET} dev awg-exit
iptables -t nat -C POSTROUTING -o eth0 -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -o eth0 -j MASQUERADE
iptables -C FORWARD -i awg-exit -j ACCEPT 2>/dev/null || iptables -A FORWARD -i awg-exit -j ACCEPT
iptables -C FORWARD -o awg-exit -j ACCEPT 2>/dev/null || iptables -A FORWARD -o awg-exit -j ACCEPT
exec sleep infinity
"""


def remote_configure_exit(
    *,
    client,
    exit_id: str,
    image: str,
    conf_text: str,
    listen_port: int,
    log: LogFn,
) -> None:
    d = _data_dir(exit_id)
    c = _container(exit_id)
    port = int(listen_port)
    exit_ssh.put_text(client, f"{d}/awg-exit.conf", conf_text)
    # Restart persistence: the container's command is /cfg/start.sh (bring up
    # awg-exit + routes/iptables, then sleep). `--restart unless-stopped` re-runs
    # it after `docker restart` / host reboot, when the netns (and awg-exit) is gone.
    exit_ssh.put_text(client, f"{d}/start.sh", EXIT_START_SCRIPT)
    script = f"""set -e
chmod 600 {d}/awg-exit.conf
chmod 755 {d}/start.sh
docker rm -f {c} >/dev/null 2>&1 || true
docker run -d --name {c} --restart unless-stopped \\
  --cap-add NET_ADMIN --device /dev/net/tun \\
  --sysctl net.ipv4.ip_forward=1 \\
  -v {d}:/cfg -p 0.0.0.0:{port}:{port}/udp {shlex.quote(image)} sh /cfg/start.sh
for i in 1 2 3 4 5 6 7 8 9 10; do
  docker exec {c} awg show awg-exit >/dev/null 2>&1 && break
  sleep 1
done
docker exec {c} awg show awg-exit
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=300)


def remote_configure_vless(
    *,
    client,
    exit_id: str,
    image: str,
    config_text: str,
    listen_port: int,
    log: LogFn,
) -> None:
    d = _data_dir(exit_id)
    c = _container(exit_id)
    port = int(listen_port)
    exit_ssh.put_text(client, f"{d}/config.json", config_text)
    # Host network: Reality must dial SNI dest from the exit. Bridge NAT on some
    # VPS blocks outbound HTTPS from containers → REALITY "failed to dial dest".
    script = f"""set -e
chmod 600 {d}/config.json
docker rm -f {c} >/dev/null 2>&1 || true
docker run -d --name {c} --restart unless-stopped --network host \\
  -v {d}:/etc/sing-box \\
  {shlex.quote(image)} -D /var/lib/sing-box -c /etc/sing-box/config.json run
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  docker exec {c} wget -qO- http://127.0.0.1:65535 >/dev/null 2>&1 || true
  docker inspect -f '{{{{.State.Running}}}}' {c} 2>/dev/null | grep -q true && break
  sleep 1
done
docker inspect -f '{{{{.State.Running}}}}' {c} | grep -q true
docker logs --tail 20 {c} || true
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=300)


def remote_harden_exit(
    client,
    *,
    listen_port: int,
    enter_ip: str,
    log: LogFn,
    transport: str = "udp",
) -> None:
    port = int(listen_port)
    proto = "tcp" if str(transport).lower() == "tcp" else "udp"
    mip = shlex.quote(enter_ip)
    script = f"""set -e
export DEBIAN_FRONTEND=noninteractive
if ! systemctl is-active --quiet fail2ban; then
  apt-get -o DPkg::Lock::Timeout=300 install -y fail2ban >/dev/null
  systemctl enable --now fail2ban
fi
# VLESS uses --network host → filter INPUT (DOCKER-USER only covers bridge publish).
iptables -N DOCKER-USER 2>/dev/null || true
while iptables -C DOCKER-USER -p {proto} --dport {port} -j DROP 2>/dev/null; do iptables -D DOCKER-USER -p {proto} --dport {port} -j DROP; done
while iptables -C DOCKER-USER -p {proto} --dport {port} -s {mip} -j ACCEPT 2>/dev/null; do iptables -D DOCKER-USER -p {proto} --dport {port} -s {mip} -j ACCEPT; done
iptables -I DOCKER-USER 1 -p {proto} --dport {port} -s {mip} -j ACCEPT
iptables -I DOCKER-USER 2 -p {proto} --dport {port} -j DROP
while iptables -C INPUT -p {proto} --dport {port} -j DROP 2>/dev/null; do iptables -D INPUT -p {proto} --dport {port} -j DROP; done
while iptables -C INPUT -p {proto} --dport {port} -s {mip} -j ACCEPT 2>/dev/null; do iptables -D INPUT -p {proto} --dport {port} -s {mip} -j ACCEPT; done
iptables -I INPUT 1 -p {proto} --dport {port} -s {mip} -j ACCEPT
iptables -I INPUT 2 -p {proto} --dport {port} -j DROP
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow from {mip} to any port {port} proto {proto} || true
fi
echo "harden: {proto.upper()} {port} allowed from {mip} only (INPUT+DOCKER-USER)"
iptables -S INPUT | head -n 15
iptables -S DOCKER-USER | head -n 10
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=300)


def remote_teardown(
    client,
    exit_id: str,
    listen_port: int | None,
    log: LogFn,
    *,
    enter_ip: str | None = None,
    transport: str | None = None,
) -> None:
    if not rc.ID_RE.match(exit_id):
        raise ValueError(t("err.exit_id"))
    names = " ".join(_also_remove_containers(exit_id))
    dirs = " ".join(_also_remove_data_dirs(exit_id))
    lines = [
        "set -e",
        f"docker rm -f {names} >/dev/null 2>&1 || true",
        f"rm -rf {dirs}",
    ]
    if listen_port:
        p = int(listen_port)
        proto = "tcp" if str(transport or "").lower() == "tcp" else "udp"
        lines.append(
            f"while iptables -C DOCKER-USER -p {proto} --dport {p} -j DROP 2>/dev/null; "
            f"do iptables -D DOCKER-USER -p {proto} --dport {p} -j DROP; done || true"
        )
        mip = (enter_ip or "").strip() or enter_public_ip()
        lines.append(
            f"iptables -D DOCKER-USER -p {proto} --dport {p} -s {shlex.quote(mip)} -j ACCEPT >/dev/null 2>&1 || true"
        )
        lines.append(
            f'if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then '
            f"ufw delete allow {p}/{proto} >/dev/null 2>&1 || true; "
            f"else iptables -D INPUT -p {proto} --dport {p} -j ACCEPT >/dev/null 2>&1 || true; fi"
        )

    exit_ssh.exec_checked(client, "\n".join(lines) + "\n", log=log, timeout=120)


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
        tunnel = {
            "endpoint": endpoint,
            "peer_public_key": secrets["exit_public_key"],
            "private_key": secrets["enter_private_key"],
            "address": esub.enter_address(n),
            "obfuscation": {k: str(v) for k, v in et.DEFAULT_OBFUSCATION.items()},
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
            "interface": f"awg-exit-{exit_id}",
            "protocol": proto,
            "transport": transport,
            "tunnel": tunnel,
            "color": str(secrets.get("color") or "#38bdf8"),
        }
    with _enter_lock:
        previous = rc.read_routing(admin_dir)
        routing = dict(previous)
        routing["custom_exits"] = [
            r for r in previous.get("custom_exits", []) if r.get("id") != exit_id
        ] + [row]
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
                iface = f"awg-exit-{exit_id}"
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
            log(f"handshake timeout after {timeout_sec}s on {interface}")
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
        s.update(
            exit_private_key=exit_kp["private_key"],
            exit_public_key=exit_kp["public_key"],
            enter_private_key=enter_kp["private_key"],
            enter_public_key=enter_kp["public_key"],
        )
        es.save_secrets(admin_dir, exit_id, s)
        obfuscation = {} if proto in ("wireguard", "wg") else et.DEFAULT_OBFUSCATION
        conf = erc.render_exit_server_conf(
            private_key=s["exit_private_key"],
            address=esub.exit_address(n),
            listen_port=int(s["listen_port"]),
            peer_public_key=s["enter_public_key"],
            peer_allowed_ips=f"10.77.{n}.2/32, {CLIENT_SUBNET}",
            obfuscation=obfuscation,
        )
        remote_configure_exit(
            client=state["client"],
            exit_id=exit_id,
            image=settings.exit_awg_image,
            conf_text=conf,
            listen_port=int(s["listen_port"]),
            log=log,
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
                )
            except Exception as exc:  # noqa: BLE001
                log(f"remote rollback error: {exc}")
        elif not snap:
            log("remote rollback skipped: secrets missing")

    def s_handshake() -> None:
        s = secrets()
        proto = str(s.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            ep_host = str(s.get("ddns_hostname") or s["ssh_host"]).strip()
            endpoint = _endpoint(ep_host, int(s["listen_port"]))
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
        if wait_handshake(f"awg-exit-{exit_id}", log):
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
        step_fns: list[tuple[str, Any]] = [
            ("ssh_connect", s_connect),
            ("system_update", s_update),
            ("install_docker", s_docker),
            ("install_exit_stack", s_install_stack),
            ("configure_exit", s_configure),
            ("harden", s_harden),
            ("wire_enter", s_wire_tracked),
            ("handshake", s_handshake),
        ]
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


