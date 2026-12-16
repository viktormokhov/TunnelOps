"""SSH remote-шаги провижининга exit (Ubuntu)."""

import shlex
from typing import Any, Callable

from app.config.settings import settings
from app.exits import exit_ssh
from app.i18n import t
from app.routing import routing_config as rc

LogFn = Callable[[str], None]
CLIENT_SUBNET = settings.vpn_subnet  # legacy default; новые exits — через internal_subnet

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


def remote_install_awg_kernel(client, log: LogFn) -> None:
    """Поставить AmneziaWG kernel module на Ubuntu-хост (PPA amnezia/ppa)."""
    script = r"""set -e
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
test "$ID" = ubuntu
apt-get -o DPkg::Lock::Timeout=300 update -y
apt-get -o DPkg::Lock::Timeout=300 install -y \
  software-properties-common gnupg2 \
  "linux-headers-$(uname -r)" || \
  apt-get -o DPkg::Lock::Timeout=300 install -y software-properties-common gnupg2 linux-headers-generic
add-apt-repository -y ppa:amnezia/ppa
apt-get -o DPkg::Lock::Timeout=300 update -y
apt-get -o DPkg::Lock::Timeout=300 install -y amneziawg
modprobe amneziawg
test -e /sys/module/amneziawg
ip link add awg-to-probe type amneziawg
ip link del awg-to-probe
echo "awg kernel module ready ($(uname -r))"
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=1800)


def remote_prepare_awg_userspace(client, log: LogFn) -> None:
    """Userspace: выгрузить модуль, если он уже был на хосте (иначе awg-quick возьмёт ядро)."""
    script = r"""set -e
if [ -e /sys/module/amneziawg ]; then
  rmmod amneziawg 2>/dev/null || true
fi
if [ -e /sys/module/amneziawg ]; then
  echo "warn: amneziawg module still loaded — container may use kernel path" >&2
else
  echo "awg dataplane: userspace (no kernel module)"
fi
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=60)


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


# После rm/recreate host-net exit — поднять соседний клиентский Amnezia на том же VPS.
_REVIVE_SIBLING_AMNEZIA = r"""
if docker inspect amnezia-awg2 >/dev/null 2>&1; then
  echo "reviving sibling amnezia-awg2 (client Amnezia on same host)"
  docker restart amnezia-awg2 >/dev/null || true
  revived=0
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    if docker exec amnezia-awg2 awg show awg0 >/dev/null 2>&1; then
      revived=1
      break
    fi
    sleep 1
  done
  if [ "$revived" = 1 ]; then
    echo "amnezia-awg2 awg0 ok"
  else
    echo "warn: amnezia-awg2 present but awg0 did not come up" >&2
  fi
fi
"""


def exit_start_script(*, internal_subnet: str | None = None) -> str:
    """Entrypoint контейнера exit: awg-up, MASQUERADE, опционально route внутренней сети."""
    route_line = ""
    if internal_subnet:
        route_line = f"ip route replace {internal_subnet} dev awg-exit\n"
    return f"""#!/bin/sh
# Container entrypoint (mounted at /cfg/start.sh). Idempotent: runs on every container start.
# Без kernel-модуля awg-quick сам падает в userspace amneziawg-go — это нормальный путь.
# MASQUERADE на iface default-route (не hardcode eth0); FORWARD через -I, иначе UFW reject съедает -A.
set -e
umask 077
cp -f /cfg/awg-exit.conf /tmp/awg-exit.conf
chmod 600 /tmp/awg-exit.conf
awg-quick down /tmp/awg-exit.conf >/dev/null 2>&1 || true
awg-quick up /tmp/awg-exit.conf
sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
{route_line}WAN=$(ip -4 route show default 2>/dev/null | awk '{{print $5; exit}}')
WAN=${{WAN:-eth0}}
iptables -t nat -C POSTROUTING -o "$WAN" -j MASQUERADE 2>/dev/null || iptables -t nat -I POSTROUTING 1 -o "$WAN" -j MASQUERADE
iptables -t nat -C POSTROUTING -s 10.77.0.0/16 -j MASQUERADE 2>/dev/null || iptables -t nat -I POSTROUTING 1 -s 10.77.0.0/16 -j MASQUERADE
iptables -C FORWARD -i awg-exit -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -i awg-exit -j ACCEPT
iptables -C FORWARD -o awg-exit -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -o awg-exit -j ACCEPT
iptables -C FORWARD -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw route allow in on awg-exit out on "$WAN" >/dev/null 2>&1 || true
  ufw route allow in on "$WAN" out on awg-exit >/dev/null 2>&1 || true
fi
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
    internal_subnet: str | None = None,
) -> None:
    d = _data_dir(exit_id)
    c = _container(exit_id)
    port = int(listen_port)
    exit_ssh.put_text(client, f"{d}/awg-exit.conf", conf_text)
    # Restart persistence: the container's command is /cfg/start.sh (bring up
    # awg-exit + routes/iptables, then sleep). `--restart unless-stopped` re-runs
    # it after `docker restart` / host reboot, when the netns (and awg-exit) is gone.
    exit_ssh.put_text(
        client,
        f"{d}/start.sh",
        exit_start_script(internal_subnet=internal_subnet),
    )
    # Host network: Docker UDP publish (-p) часто глотает handshake на VPS;
    # listen напрямую на хосте (как VLESS Reality).
    # На одном VPS часто рядом клиентский amnezia-awg2 (тот же kmod amneziawg).
    # Пересоздание host-net exit роняет awg0 у соседнего контейнера — поднимаем обратно.
    script = f"""set -e
chmod 600 {d}/awg-exit.conf
chmod 755 {d}/start.sh
docker rm -f {c} >/dev/null 2>&1 || true
docker run -d --name {c} --restart unless-stopped --network host \\
  --log-opt max-size=2m --log-opt max-file=2 \\
  --cap-add NET_ADMIN --device /dev/net/tun \\
  -v {d}:/cfg {shlex.quote(image)} sh /cfg/start.sh
ok=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if docker exec {c} awg show awg-exit >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  echo "awg-exit did not come up; container logs:" >&2
  docker logs --tail 80 {c} >&2 || true
  docker ps -a --filter name=^{c}$ --format '{{{{.Status}}}}' >&2 || true
  exit 1
fi
echo "awg listen UDP {port} (host network)"
docker exec {c} awg show awg-exit
{_REVIVE_SIBLING_AMNEZIA}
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
    ssh_port: int | None = None,
) -> None:
    """Allowlist порта exit + fail2ban ignore enter; SSH не меняем (порт — из secrets/sshd)."""
    port = int(listen_port)
    proto = "tcp" if str(transport).lower() == "tcp" else "udp"
    mip = shlex.quote(enter_ip)
    hint = int(ssh_port) if ssh_port and 1 <= int(ssh_port) <= 65535 else 22
    script = f"""set -e
export DEBIAN_FRONTEND=noninteractive
# SSH не трогаем. Страховочный allow: порт из secrets + то, что реально слушает sshd.
SSH_PORTS="{hint}"
cfg_ports=$(sshd -T 2>/dev/null | awk '/^port /{{print $2}}' || true)
[ -n "$cfg_ports" ] && SSH_PORTS="$SSH_PORTS $cfg_ports"
listen_ports=$(ss -lntH 2>/dev/null | awk '/sshd/{{print $4}}' | sed -n 's/.*:\\([0-9][0-9]*\\)$/\\1/p' || true)
[ -n "$listen_ports" ] && SSH_PORTS="$SSH_PORTS $listen_ports"
SSH_PORTS=$(echo "$SSH_PORTS" | tr ' ' '\\n' | awk '/^[0-9]+$/ && $1>=1 && $1<=65535' | sort -nu | tr '\\n' ' ')
[ -z "$SSH_PORTS" ] && SSH_PORTS="22"
for sp in $SSH_PORTS; do
  iptables -C INPUT -p tcp --dport "$sp" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$sp" -j ACCEPT
  if command -v ufw >/dev/null 2>&1; then
    ufw allow "$sp"/tcp >/dev/null 2>&1 || true
  fi
done
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null 2>&1 || true
fi
if ! systemctl is-active --quiet fail2ban; then
  apt-get -o DPkg::Lock::Timeout=300 install -y fail2ban >/dev/null
  systemctl enable --now fail2ban
fi
# ignoreip: loopback + public IP хаба (иначе fail2ban может отрезать SSH с хаба).
mkdir -p /etc/fail2ban/jail.d
cat > /etc/fail2ban/jail.d/tunnel-ops-ignore.conf <<EOF
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1 {enter_ip}
EOF
fail2ban-client reload >/dev/null 2>&1 || systemctl reload fail2ban >/dev/null 2>&1 || true
# AWG/VLESS exit — --network host → режет INPUT; DOCKER-USER на случай старых bridge-контейнеров.
# Только порт туннеля; SSH сюда не входит.
iptables -N DOCKER-USER 2>/dev/null || true
while iptables -C DOCKER-USER -p {proto} --dport {port} -j DROP 2>/dev/null; do iptables -D DOCKER-USER -p {proto} --dport {port} -j DROP; done
while iptables -C DOCKER-USER -p {proto} --dport {port} -s {mip} -j ACCEPT 2>/dev/null; do iptables -D DOCKER-USER -p {proto} --dport {port} -s {mip} -j ACCEPT; done
iptables -I DOCKER-USER 1 -p {proto} --dport {port} -s {mip} -j ACCEPT
iptables -I DOCKER-USER 2 -p {proto} --dport {port} -j DROP
while iptables -C INPUT -p {proto} --dport {port} -j DROP 2>/dev/null; do iptables -D INPUT -p {proto} --dport {port} -j DROP; done
while iptables -C INPUT -p {proto} --dport {port} -s {mip} -j ACCEPT 2>/dev/null; do iptables -D INPUT -p {proto} --dport {port} -s {mip} -j ACCEPT; done
# SSH accept уже вверху; дальше — порт туннеля.
iptables -I INPUT 2 -p {proto} --dport {port} -s {mip} -j ACCEPT
iptables -I INPUT 3 -p {proto} --dport {port} -j DROP
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow from {mip} to any port {port} proto {proto} || true
fi
echo "harden: {proto.upper()} {port} from {mip} only; SSH ports kept open: $SSH_PORTS"
iptables -S INPUT | head -n 15
iptables -S DOCKER-USER | head -n 10
"""
    exit_ssh.exec_checked(client, script, log=log, timeout=300)


def remote_teardown_script(
    exit_id: str,
    listen_port: int | None,
    *,
    enter_ip: str | None = None,
    transport: str | None = None,
    awg_dataplane: str | None = None,
) -> str:
    """Shell для remote teardown (host-net awg-exit + UFW/iptables + container)."""
    if not rc.ID_RE.match(exit_id):
        raise ValueError(t("err.exit_id"))
    c = _container(exit_id)
    names = " ".join(_also_remove_containers(exit_id))
    dirs = " ".join(_also_remove_data_dirs(exit_id))
    # host-net: awg-exit живёт в netns хоста и переживает docker rm — гасим явно.
    lines = [
        "set -e",
        f"docker exec {c} sh -c 'awg-quick down /tmp/awg-exit.conf 2>/dev/null || "
        f"awg-quick down /cfg/awg-exit.conf 2>/dev/null || ip link del awg-exit' "
        f">/dev/null 2>&1 || true",
        "ip link del awg-exit >/dev/null 2>&1 || true",
        f"docker rm -f {names} >/dev/null 2>&1 || true",
        f"rm -rf {dirs}",
        "rmdir /opt/tunnel-ops/exit 2>/dev/null || true",
        "rmdir /opt/tunnel-ops 2>/dev/null || true",
        # FORWARD/UFW route, которые ставит exit_start_script
        "while iptables -D FORWARD -i awg-exit -j ACCEPT 2>/dev/null; do true; done",
        "while iptables -D FORWARD -o awg-exit -j ACCEPT 2>/dev/null; do true; done",
        r"""if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  WAN=$(ip -4 route show default 2>/dev/null | awk '{print $5; exit}')
  for w in "$WAN" eth0 ens3 enp1s0; do
    [ -n "$w" ] || continue
    ufw route delete allow in on awg-exit out on "$w" >/dev/null 2>&1 || true
    ufw route delete allow in on "$w" out on awg-exit >/dev/null 2>&1 || true
  done
fi""",
        # NAT /30 exit-подсети, если других exit-* уже нет
        r"""if ! docker ps -a --format '{{.Names}}' 2>/dev/null | grep -q '^exit-'; then
  while iptables -t nat -D POSTROUTING -s 10.77.0.0/16 -j MASQUERADE 2>/dev/null; do true; done
fi""",
    ]
    if listen_port:
        p = int(listen_port)
        proto = "tcp" if str(transport or "").lower() == "tcp" else "udp"
        mip = (enter_ip or "").strip() or enter_public_ip()
        mip_q = shlex.quote(mip)
        lines.append(
            f"while iptables -C DOCKER-USER -p {proto} --dport {p} -j DROP 2>/dev/null; "
            f"do iptables -D DOCKER-USER -p {proto} --dport {p} -j DROP; done || true"
        )
        lines.append(
            f"iptables -D DOCKER-USER -p {proto} --dport {p} -s {mip_q} -j ACCEPT >/dev/null 2>&1 || true"
        )
        lines.append(
            f"while iptables -C INPUT -p {proto} --dport {p} -j DROP 2>/dev/null; "
            f"do iptables -D INPUT -p {proto} --dport {p} -j DROP; done || true"
        )
        lines.append(
            f"iptables -D INPUT -p {proto} --dport {p} -s {mip_q} -j ACCEPT >/dev/null 2>&1 || true"
        )
        lines.append(
            f'if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then '
            f"ufw delete allow from {mip_q} to any port {p} proto {proto} >/dev/null 2>&1 || true; "
            f"ufw delete allow {p}/{proto} >/dev/null 2>&1 || true; fi"
        )
    if str(awg_dataplane or "").strip().lower() == "kernel":
        # Не трогаем kmod, если на хосте живёт клиентский amnezia-awg2.
        # awg-exit уже снят выше; здесь только пакет/модуль.
        lines.append(
            r"""export DEBIAN_FRONTEND=noninteractive
if docker inspect amnezia-awg2 >/dev/null 2>&1; then
  echo "skip awg kmod remove: sibling amnezia-awg2 present"
else
  for iface in $(ip -o link show type amneziawg 2>/dev/null | awk -F: '{print $2}' | tr -d ' '); do
    [ "$iface" = awg0 ] && continue
    ip link del "$iface" 2>/dev/null || true
  done
  rmmod amneziawg 2>/dev/null || true
  apt-get -o DPkg::Lock::Timeout=300 remove -y amneziawg >/dev/null 2>&1 || true
  apt-get -o DPkg::Lock::Timeout=300 purge -y amneziawg >/dev/null 2>&1 || true
  if [ -e /sys/module/amneziawg ]; then
    echo "warn: amneziawg module still loaded" >&2
  else
    echo "awg kernel module removed"
  fi
fi"""
        )
    lines.append(_REVIVE_SIBLING_AMNEZIA)
    return "\n".join(lines) + "\n"


def remote_teardown(
    client,
    exit_id: str,
    listen_port: int | None,
    log: LogFn,
    *,
    enter_ip: str | None = None,
    transport: str | None = None,
    awg_dataplane: str | None = None,
) -> None:
    script = remote_teardown_script(
        exit_id,
        listen_port,
        enter_ip=enter_ip,
        transport=transport,
        awg_dataplane=awg_dataplane,
    )
    exit_ssh.exec_checked(client, script, log=log, timeout=300)


