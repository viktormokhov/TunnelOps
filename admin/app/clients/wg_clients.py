"""Plain WireGuard clients on wg-plain (UDP 995) — routers without AmneziaWG."""
import re
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any

from app.i18n import t
from app.clients import client_keys as ck
from app.clients import clients_config as cc
from app.config.settings import settings
from app.protocols import protocols_config as pc

CONTAINER = settings.amnezia_container
WG_DIR = "/opt/amnezia/awg"
WG_CONF = f"{WG_DIR}/wg-plain.conf"
WG_HOST_DIR = "/opt/amnezia-awg2-data/awg"
WG_HOST_CONF = f"{WG_HOST_DIR}/wg-plain.conf"
WG_TABLE = "wg_clients.json"
IFACE = "wg-plain"
IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")


def admin_dir() -> Path:
    return Path(settings.sing_box_dir) / "admin"


def _inbound() -> dict[str, Any]:
    return pc.inbound(admin_dir(), "wireguard")


def _docker(args: list[str], timeout: int = 30) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["docker", "exec", CONTAINER, *args],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _read_conf() -> str:
    r = _docker(["cat", WG_CONF])
    if r.returncode != 0:
        raise RuntimeError(f"cannot read {WG_CONF}: {r.stderr.strip()}")
    return r.stdout or ""


def _write_conf(content: str) -> None:
    script = f"cat > {WG_CONF} <<'EOF'\n{content.rstrip()}\nEOF\nchmod 644 {WG_CONF}\n"
    r = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "sh"],
        input=script,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"cannot write {WG_CONF}: {r.stderr.strip()}")


def _awg_host_dir() -> str:
    """Host directory with wg-plain.conf/keys (same tree amnezia mounts)."""
    from app.protocols.apply_host import HOST_COMPOSE, _host_repo_root

    candidates: list[str] = []
    repo = _host_repo_root()
    if repo:
        candidates.append(f"{repo}/amnezia/awg")
    candidates.extend(
        [
            f"{HOST_COMPOSE}/amnezia/awg",
            WG_HOST_DIR,
        ]
    )
    for cand in candidates:
        # Prefer path that docker can bind; existence probed loosely via mount later.
        if cand:
            return cand
    return WG_HOST_DIR


def _host_wg_cmd(cmd: str, timeout: int = 90) -> subprocess.CompletedProcess[str]:
    """Invoke host script via nested docker (admin has no host-scripts mount)."""
    from app.protocols.apply_host import HOST_SCRIPTS, _resolve_sing_box_host

    host_scripts = HOST_SCRIPTS
    sing_box = _resolve_sing_box_host()
    awg_dir = _awg_host_dir()
    ib = _inbound()
    port = int(ib.get("listen_port") or 51820)

    def _env_token(val: str | None, default: str) -> str:
        # .env often has "value  # comment" — take the first token only.
        raw = (val or default).split("#", 1)[0].strip()
        return (raw.split() or [default])[0]

    core = _env_token(getattr(settings, "vpn_core_container", None), "vpn-core")
    vpn_subnet = _env_token(getattr(settings, "vpn_subnet", None), "10.8.1.0/24")
    wg_vip = _env_token(getattr(settings, "wg_plain_vip", None), "10.8.1.253")
    return subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--privileged",
            "--pid=host",
            "-v",
            f"{host_scripts}:{host_scripts}:ro",
            "-v",
            f"{awg_dir}:{awg_dir}",
            "-v",
            f"{WG_HOST_DIR}:{WG_HOST_DIR}",
            "-v",
            f"{sing_box}:{sing_box}",
            "-v",
            "/tmp:/tmp",
            "-v",
            "/etc/wireguard:/etc/wireguard",
            "-v",
            "/var/run/docker.sock:/var/run/docker.sock",
            "-v",
            "/usr/bin/docker:/usr/bin/docker:ro",
            "-v",
            "/usr/bin/wg:/usr/bin/wg:ro",
            "-v",
            "/usr/bin/nsenter:/usr/bin/nsenter:ro",
            "-v",
            "/usr/sbin/ip:/usr/sbin/ip:ro",
            "-v",
            "/usr/sbin/iptables:/usr/sbin/iptables:ro",
            "-v",
            "/lib/x86_64-linux-gnu:/lib/x86_64-linux-gnu:ro",
            "-v",
            "/lib64:/lib64:ro",
            "-e",
            "PATH=/usr/sbin:/usr/bin:/bin",
            "-e",
            f"VPN_CORE_CONTAINER={core}",
            "-e",
            f"VPN_SUBNET={vpn_subnet}",
            "-e",
            f"WG_PLAIN_VIP={wg_vip}",
            "-e",
            f"SING_BOX_DIR={sing_box}",
            "-e",
            f"AMNEZIA_AWG_DIR={awg_dir}",
            "-e",
            f"WG_PLAIN_PORT={port}",
            "ubuntu:24.04",
            "bash",
            f"{host_scripts}/wg-plain-cmd.sh",
            cmd,
        ],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _syncconf() -> None:
    r = _host_wg_cmd("apply")
    if r.returncode != 0:
        raise RuntimeError(f"wg-plain apply failed: {r.stderr.strip() or r.stdout.strip()}")


def _genkey() -> str:
    r = _docker(["wg", "genkey"])
    if r.returncode != 0:
        raise RuntimeError(f"wg genkey failed: {r.stderr.strip()}")
    return (r.stdout or "").strip()


def _pubkey(private: str) -> str:
    r = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "wg", "pubkey"],
        input=private + "\n",
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"wg pubkey failed: {r.stderr.strip()}")
    return (r.stdout or "").strip()


def _read_server_public() -> str:
    r = _docker(["cat", f"{WG_DIR}/wg-plain.pub"])
    if r.returncode != 0:
        raise RuntimeError("wg-plain.pub missing")
    return (r.stdout or "").strip()


def _read_psk() -> str:
    r = _docker(["cat", f"{WG_DIR}/wg-plain.psk"])
    if r.returncode != 0:
        raise RuntimeError("wg-plain.psk missing")
    return (r.stdout or "").strip()


def table_path() -> Path:
    return admin_dir() / WG_TABLE


def load_table() -> list[dict[str, Any]]:
    path = table_path()
    if not path.exists():
        return []
    import json

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def save_table(rows: list[dict[str, Any]]) -> None:
    import json

    path = table_path()
    path.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def list_clients() -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for item in load_table():
        if not isinstance(item, dict):
            continue
        client_id = str(item.get("client_id", "")).strip()
        name = str(item.get("name", "")).strip()
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if not client_id and not name:
            continue
        rows.append(
            {
                "client_id": client_id,
                "amnezia_name": name,
                "vpn_ip": vpn_ip,
                "tunnel_type": "wireguard",
            }
        )
    return rows


def parse_peer_ips(conf: str) -> set[str]:
    return cc.parse_awg_peer_ips(conf)


def _append_peer(conf: str, public_key: str, psk: str, client_ip: str) -> str:
    block = (
        f"\n[Peer]\n"
        f"PublicKey = {public_key}\n"
        f"PresharedKey = {psk}\n"
        f"AllowedIPs = {client_ip}/32\n"
    )
    return conf.rstrip() + block + "\n"


def _remove_peer(conf: str, public_key: str) -> tuple[str, str]:
    key = public_key.strip()
    parts = conf.split("[Peer]")
    if len(parts) < 2:
        raise ValueError(t("err.peer_not_found"))
    kept = [parts[0].rstrip()]
    removed_ip = ""
    for block in parts[1:]:
        chunk = "[Peer]" + block
        if re.search(rf"PublicKey\s*=\s*{re.escape(key)}", chunk):
            m = re.search(r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32", chunk)
            if m:
                removed_ip = m.group(1)
            continue
        kept.append("[Peer]" + block.rstrip())
    if not removed_ip:
        raise ValueError(t("err.client_not_on_server"))
    return "\n\n".join(p for p in kept if p.strip()) + "\n", removed_ip


def _upsert_table(public_key: str, name: str, client_ip: str) -> None:
    rows = [r for r in load_table() if isinstance(r, dict)]
    new_rows: list[dict[str, Any]] = []
    updated = False
    for row in rows:
        cid = str(row.get("client_id", "")).strip()
        row_name = str(row.get("name", "")).strip()
        if row_name == name and cid != public_key:
            continue
        if cid == public_key:
            new_rows.append(
                {
                    "client_id": public_key,
                    "name": name,
                    "vpn_ip": client_ip,
                    "created_at": row.get("created_at")
                    or datetime.now().strftime("%a %b %d %H:%M:%S %Y"),
                }
            )
            updated = True
            continue
        new_rows.append(row)
    if not updated:
        new_rows.append(
            {
                "client_id": public_key,
                "name": name,
                "vpn_ip": client_ip,
                "created_at": datetime.now().strftime("%a %b %d %H:%M:%S %Y"),
            }
        )
    save_table(new_rows)


def _remove_table_row(public_key: str) -> bool:
    rows = load_table()
    new_rows = [r for r in rows if str(r.get("client_id", "")).strip() != public_key.strip()]
    if len(new_rows) == len(rows):
        return False
    save_table(new_rows)
    return True


def _render_client_config(
    *,
    client_ip: str,
    client_private_key: str,
    server_public_key: str,
    psk: str,
    endpoint_host: str,
    endpoint_port: int,
    dns_primary: str,
    dns_secondary: str,
) -> str:
    return "\n".join(
        [
            "[Interface]",
            f"PrivateKey = {client_private_key}",
            f"Address = {client_ip}/32",
            f"DNS = {dns_primary}, {dns_secondary}",
            "",
            "[Peer]",
            f"PublicKey = {server_public_key}",
            f"PresharedKey = {psk}",
            "AllowedIPs = 0.0.0.0/0, ::/0",
            f"Endpoint = {endpoint_host}:{endpoint_port}",
            "PersistentKeepalive = 25",
            "",
        ]
    )


def get_client_config(client_id: str) -> dict[str, Any]:
    client_id = (client_id or "").strip()
    private_key = ck.get_key(admin_dir(), client_id)
    if not private_key:
        raise LookupError("no_stored_key")
    conf = _read_conf()
    vpn_ip = ""
    for item in load_table():
        if str(item.get("client_id", "")).strip() == client_id:
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            break
    if not vpn_ip:
        m = re.search(
            rf"PublicKey\s*=\s*{re.escape(client_id)}.*?AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32",
            conf,
            re.S,
        )
        if m:
            vpn_ip = m.group(1)
    if not IP_RE.match(vpn_ip):
        raise ValueError(t("err.vpn_ip"))
    ib = _inbound()
    native_config = _render_client_config(
        client_ip=vpn_ip,
        client_private_key=private_key,
        server_public_key=_read_server_public(),
        psk=_read_psk(),
        endpoint_host=ib["endpoint_host"],
        endpoint_port=ib["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )
    return {
        "ok": True,
        "client_id": client_id,
        "vpn_ip": vpn_ip,
        "tunnel_type": "wireguard",
        "vpn_link": "",
        "native_config": native_config,
        "client_id_short": client_id[:16],
    }


def delete_client(client_id: str) -> dict[str, Any]:
    client_id = (client_id or "").strip()
    if not client_id:
        raise ValueError(t("err.client_id_required"))
    vpn_ip = ""
    for item in load_table():
        if str(item.get("client_id", "")).strip() == client_id:
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            break
    conf = _read_conf()
    peer_removed = False
    try:
        updated, removed_ip = _remove_peer(conf, client_id)
        if removed_ip:
            vpn_ip = removed_ip
        peer_removed = True
        _write_conf(updated)
        _syncconf()
    except ValueError:
        pass
    table_removed = _remove_table_row(client_id)
    if not peer_removed and not table_removed and not ck.get_key(admin_dir(), client_id):
        raise ValueError(t("err.client_not_found"))
    ck.delete_key(admin_dir(), client_id)
    return {
        "ok": True,
        "client_id": client_id,
        "vpn_ip": vpn_ip,
        "tunnel_type": "wireguard",
        "peer_removed": peer_removed,
        "clients_table_removed": table_removed,
    }


def create_client(name: str, *, allocated_ips: set[str] | None = None) -> dict[str, Any]:
    name = (name or "").strip()
    if not name:
        raise ValueError(t("err.client_name_required"))

    for item in list(load_table()):
        if str(item.get("name", "")).strip() == name:
            delete_client(str(item.get("client_id", "")).strip())

    conf = _read_conf()
    allocated = allocated_ips if allocated_ips is not None else set()
    allocated |= parse_peer_ips(conf)
    allocated |= {str(r.get("vpn_ip", "")).strip() for r in load_table()}
    client_ip = cc.next_free_vpn_ip(allocated)

    client_private = _genkey()
    client_public = _pubkey(client_private)
    server_public = _read_server_public()
    psk = _read_psk()

    updated = _append_peer(conf, client_public, psk, client_ip)
    _write_conf(updated)
    _upsert_table(client_public, name, client_ip)
    ck.save_key(admin_dir(), client_public, client_private)
    _syncconf()

    ib = _inbound()
    native_config = _render_client_config(
        client_ip=client_ip,
        client_private_key=client_private,
        server_public_key=server_public,
        psk=psk,
        endpoint_host=ib["endpoint_host"],
        endpoint_port=ib["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )
    return {
        "ok": True,
        "client_name": name,
        "client_id": client_public,
        "vpn_ip": client_ip,
        "tunnel_type": "wireguard",
        "dns_primary": ib["dns_primary"],
        "dns_secondary": ib["dns_secondary"],
        "vpn_link": "",
        "native_config": native_config,
        "client_id_short": client_public[:16],
    }


def reissue_client(client_id: str, *, allocated_ips: set[str] | None = None) -> dict[str, Any]:
    """Rotate client keys in place: keep name + VPN IP, replace peer public key."""
    del allocated_ips
    client_id = (client_id or "").strip()
    if not client_id:
        raise ValueError(t("err.client_id_required"))

    name = ""
    vpn_ip = ""
    for item in load_table():
        if str(item.get("client_id", "")).strip() == client_id:
            name = str(item.get("name", "")).strip()
            vpn_ip = str(item.get("vpn_ip", "")).strip()
            break
    if not name:
        raise ValueError(t("err.client_not_found"))

    conf = _read_conf()
    if not IP_RE.match(vpn_ip or ""):
        m = re.search(
            rf"PublicKey\s*=\s*{re.escape(client_id)}.*?AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32",
            conf,
            re.S,
        )
        if m:
            vpn_ip = m.group(1)
    if not IP_RE.match(vpn_ip or ""):
        raise ValueError(t("err.reissue_vpn_ip"))

    client_private = _genkey()
    client_public = _pubkey(client_private)
    server_public = _read_server_public()
    psk = _read_psk()

    try:
        conf, _ = _remove_peer(conf, client_id)
    except ValueError:
        pass
    # Strip any leftover peers still bound to this IP, then append rotated key.
    parts = conf.split("[Peer]")
    removed_by_ip: list[str] = []
    if len(parts) >= 2:
        kept = [parts[0].rstrip()]
        for block in parts[1:]:
            chunk = "[Peer]" + block
            m_ip = re.search(r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32", chunk)
            if m_ip and m_ip.group(1) == vpn_ip:
                m_key = re.search(r"PublicKey\s*=\s*(\S+)", chunk)
                if m_key:
                    removed_by_ip.append(m_key.group(1).strip())
                continue
            kept.append("[Peer]" + block.rstrip())
        if removed_by_ip:
            conf = "\n\n".join(p for p in kept if p.strip()) + "\n"
            for old_key in removed_by_ip:
                if old_key != client_id:
                    _remove_table_row(old_key)
                    ck.delete_key(admin_dir(), old_key)
    conf = _append_peer(conf, client_public, psk, vpn_ip)
    _write_conf(conf)
    _syncconf()

    _remove_table_row(client_id)
    _upsert_table(client_public, name, vpn_ip)
    ck.delete_key(admin_dir(), client_id)
    ck.save_key(admin_dir(), client_public, client_private)

    ib = _inbound()
    native_config = _render_client_config(
        client_ip=vpn_ip,
        client_private_key=client_private,
        server_public_key=server_public,
        psk=psk,
        endpoint_host=ib["endpoint_host"],
        endpoint_port=ib["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )
    return {
        "ok": True,
        "client_name": name,
        "client_id": client_public,
        "previous_client_id": client_id,
        "vpn_ip": vpn_ip,
        "tunnel_type": "wireguard",
        "dns_primary": ib["dns_primary"],
        "dns_secondary": ib["dns_secondary"],
        "vpn_link": "",
        "native_config": native_config,
        "client_id_short": client_public[:16],
    }
