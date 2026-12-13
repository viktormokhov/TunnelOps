"""SSH remote-шаги провижининга exit (Ubuntu)."""

import shlex
from typing import Any, Callable

from app.config.settings import settings
from app.exits import exit_ssh
from app.i18n import t
from app.routing import routing_config as rc

LogFn = Callable[[str], None]
CLIENT_SUBNET = settings.vpn_subnet

# remote operations (Ubuntu over SSH)
# --------------------------------------------------------------------------

def ssh_connect_from_secrets(secrets: dict[str, Any]):
    """SSH-клиент из secrets exit. В secrets обязателен auth_mode: key|password."""
    auth_mode = str(secrets.get("auth_mode") or "").strip().lower()
    if auth_mode not in {"key", "password"}:
        raise ValueError("auth_mode must be 'key' or 'password'")
    return exit_ssh.connect(
        host=secrets["ssh_host"],
        port=int(secrets.get("ssh_port") or 22),
        username=secrets.get("ssh_user") or "root",
        auth_mode=auth_mode,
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


