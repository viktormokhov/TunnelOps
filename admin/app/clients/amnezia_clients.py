"""Create Amnezia AWG clients with default AdGuard DNS."""
import json
import re
import subprocess
from datetime import datetime
from typing import Any

from pathlib import Path

from app.i18n import t
from app.clients import client_keys as ck
from app.clients import clients_config as cc
from app.clients.amnezia_vpn_link_codec import encode_vpn_link
from app.config.settings import settings
from app.protocols import protocols_config as pc

AWG_DIR = "/opt/amnezia/awg"
AWG_CONF = f"{AWG_DIR}/awg0.conf"
CLIENTS_TABLE = settings.amnezia_clients_table
CONTAINER = settings.amnezia_container


def admin_dir() -> Path:
    return Path(settings.sing_box_dir) / "admin"


def _inbound() -> dict[str, Any]:
    return pc.inbound(admin_dir(), "amnezia")


IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
AWG_PARAM_KEYS = {
    "HeaderProtectionKey",
    "Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4",
    "H1", "H2", "H3", "H4", "I1", "I2", "I3", "I4", "I5", "MTU",
}
# AmneziaWG 2.0: S1–S4 и H1–H4 совпадают с сервером; I1–I5 — CPS (если заданы).
AWG_V2_PARAM_ORDER = (
    "HeaderProtectionKey",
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
    "I1",
    "I2",
    "I3",
    "I4",
    "I5",
)
AWG_V2_CLIENT_PARAM_KEYS = frozenset((*AWG_V2_PARAM_ORDER, "MTU"))
AWG_PROTOCOL_VERSION_V3 = "3"
AWG_PROTOCOL_VERSION_V2 = "2"
AWG_PROTOCOL_VERSION_LEGACY = "1.5"
DEFAULT_CLIENT_MTU = "1376"


def _detect_protocol_version(iface_params: dict[str, str]) -> str:
    """
    AWG 2.0 на сервере: S3+S4 на [Interface] и H1–H4 как диапазоны (x-y).
    Так Amnezia в UI показывает «version 2» — не по Jmin и не по имени контейнера.
    """
    hpk = (iface_params.get("HeaderProtectionKey") or "").strip()
    if hpk:
        return AWG_PROTOCOL_VERSION_V3
    s3 = (iface_params.get("S3") or "").strip()
    s4 = (iface_params.get("S4") or "").strip()
    h1 = (iface_params.get("H1") or "").strip()
    if s3 and s4 and "-" in h1:
        return AWG_PROTOCOL_VERSION_V2
    return AWG_PROTOCOL_VERSION_LEGACY


def _parse_commented_cps_templates(conf: str) -> dict[str, str]:
    """CPS I1–I5 из закомментированных строк awg0.conf (шаблон Amnezia при установке AWG 2.0)."""
    templates: dict[str, str] = {}
    in_iface = False
    for raw in conf.splitlines():
        line = raw.strip()
        if line == "[Interface]":
            in_iface = True
            continue
        if in_iface and line.startswith("[") and not line.startswith("#"):
            break
        if not in_iface or not line.startswith("#") or "=" not in line:
            continue
        stripped = line.lstrip("#").strip()
        key, val = stripped.split("=", 1)
        key = key.strip()
        val = val.strip()
        if key in {"I1", "I2", "I3", "I4", "I5"} and val:
            templates[key] = val
    return templates


def _docker(args: list[str], timeout: int = 30) -> subprocess.CompletedProcess[str]:
    cmd = ["docker", "exec", CONTAINER, *args]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)


def _read_file(path: str) -> str:
    r = _docker(["cat", path])
    if r.returncode != 0:
        raise RuntimeError(f"cannot read {path}: {r.stderr.strip()}")
    return r.stdout


def _write_file(path: str, content: str, mode: int = 0o644) -> None:
    r = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "tee", path],
        input=content,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"cannot write {path}: {r.stderr.strip()}")
    _docker(["chmod", oct(mode)[2:], path])


def _awg_genkey() -> str:
    r = _docker(["awg", "genkey"])
    if r.returncode != 0:
        raise RuntimeError(f"awg genkey failed: {r.stderr.strip()}")
    return r.stdout.strip()


def _awg_pubkey(private_key: str) -> str:
    r = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "awg", "pubkey"],
        input=private_key,
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"awg pubkey failed: {r.stderr.strip()}")
    return r.stdout.strip()


def _parse_interface(conf: str) -> dict[str, Any]:
    params: dict[str, str] = {}
    listen_port = _inbound()["listen_port"]
    in_iface = False
    for raw in conf.splitlines():
        line = raw.strip()
        if line == "[Interface]":
            in_iface = True
            continue
        if in_iface and line.startswith("["):
            break
        if not in_iface or "=" not in line:
            continue
        if line.startswith("#"):
            continue
        cleaned = line.strip()
        key, val = cleaned.split("=", 1)
        key = key.strip()
        val = val.strip()
        if key == "ListenPort":
            listen_port = int(val)
        elif key in AWG_PARAM_KEYS:
            params[key] = val
    for key, val in _parse_commented_cps_templates(conf).items():
        params.setdefault(key, val)
    return {"params": params, "listen_port": listen_port}


def _next_client_ip(allocated: set[str]) -> str:
    return cc.next_free_vpn_ip(allocated)


def _append_peer(conf: str, public_key: str, psk: str, client_ip: str) -> str:
    block = (
        f"\n[Peer]\n"
        f"PublicKey = {public_key}\n"
        f"PresharedKey = {psk}\n"
        f"AllowedIPs = {client_ip}/32\n"
    )
    return conf.rstrip() + block


def _syncconf() -> None:
    script = (
        f"awg syncconf awg0 <(awg-quick strip {AWG_CONF})"
    )
    r = subprocess.run(
        ["docker", "exec", CONTAINER, "bash", "-lc", script],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"awg syncconf failed: {r.stderr.strip() or r.stdout.strip()}")


def _load_clients_table() -> list[dict[str, Any]]:
    raw = _read_file(CLIENTS_TABLE)
    data = json.loads(raw or "[]")
    if not isinstance(data, list):
        return []
    return data


def _save_clients_table(rows: list[dict[str, Any]]) -> None:
    payload = json.dumps(rows, indent=4, ensure_ascii=False) + "\n"
    _write_file(CLIENTS_TABLE, payload, mode=0o111)


def _client_rows_by_name(name: str) -> list[dict[str, Any]]:
    want = (name or "").strip()
    if not want:
        return []
    rows: list[dict[str, Any]] = []
    for row in _load_clients_table():
        if not isinstance(row, dict):
            continue
        user = row.get("userData") if isinstance(row.get("userData"), dict) else {}
        if str(user.get("clientName", "")).strip() == want:
            rows.append(row)
    return rows


def _known_client_ids(table: list[dict[str, Any]] | None = None) -> set[str]:
    ids: set[str] = set()
    for row in table if table is not None else _load_clients_table():
        if not isinstance(row, dict):
            continue
        cid = str(row.get("clientId", "")).strip()
        if cid:
            ids.add(cid)
    return ids


def _purge_orphan_peers(conf: str, known_ids: set[str]) -> tuple[str, list[str]]:
    """Удаляет peer'ы, которых нет в clientsTable (типичный мусор после Amnezia)."""
    parts = conf.split("[Peer]")
    if len(parts) < 2:
        return conf, []
    kept = [parts[0].rstrip()]
    removed: list[str] = []
    for block in parts[1:]:
        chunk = "[Peer]" + block
        match = re.search(r"PublicKey\s*=\s*(\S+)", chunk)
        pubkey = match.group(1).strip() if match else ""
        if pubkey and pubkey not in known_ids:
            removed.append(pubkey)
            continue
        kept.append("[Peer]" + block.rstrip())
    if not removed:
        return conf, []
    return "\n\n".join(p for p in kept if p.strip()) + "\n", removed


def _remove_peers_by_ip(conf: str, vpn_ip: str) -> tuple[str, list[str]]:
    """Drop every peer bound to vpn_ip/32. Returns updated conf and removed public keys."""
    ip = (vpn_ip or "").strip()
    if not IP_RE.match(ip):
        raise ValueError(t("err.vpn_ip"))
    parts = conf.split("[Peer]")
    if len(parts) < 2:
        return conf, []
    kept = [parts[0].rstrip()]
    removed_keys: list[str] = []
    for block in parts[1:]:
        chunk = "[Peer]" + block
        m_ip = re.search(r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32", chunk)
        if m_ip and m_ip.group(1) == ip:
            m_key = re.search(r"PublicKey\s*=\s*(\S+)", chunk)
            if m_key:
                removed_keys.append(m_key.group(1).strip())
            continue
        kept.append("[Peer]" + block.rstrip())
    if not removed_keys:
        return conf, []
    return "\n\n".join(p for p in kept if p.strip()) + "\n", removed_keys


def _delete_clients_by_name(name: str) -> list[str]:
    deleted: list[str] = []
    for row in _client_rows_by_name(name):
        client_id = str(row.get("clientId", "")).strip()
        if not client_id:
            continue
        try:
            delete_client(client_id)
            deleted.append(client_id)
        except ValueError:
            ck.delete_key(admin_dir(), client_id)
    return deleted


def _peer_vpn_ip(conf: str, public_key: str) -> str:
    key = public_key.strip()
    for block in conf.split("[Peer]")[1:]:
        if not re.search(rf"PublicKey\s*=\s*{re.escape(key)}", block):
            continue
        match = re.search(r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32", block)
        if match:
            return match.group(1)
    raise ValueError(t("err.peer_not_on_server"))


def client_name_by_id(public_key: str) -> str:
    public_key = (public_key or "").strip()
    for row in _load_clients_table():
        if str(row.get("clientId", "")).strip() != public_key:
            continue
        user = row.get("userData") if isinstance(row.get("userData"), dict) else {}
        name = str(user.get("clientName", "")).strip()
        if name:
            return name
    raise ValueError(t("err.client_not_in_table"))


def _subnet_from_client_ip(client_ip: str) -> str:
    parts = (client_ip or "").strip().split(".")
    if len(parts) == 4:
        return ".".join(parts[:3] + ["0"])
    return "10.8.1.0"


def _awg_param_fields(iface_params: dict[str, str]) -> dict[str, str]:
    fields: dict[str, str] = {}
    for key in AWG_V2_PARAM_ORDER:
        val = (iface_params.get(key) or "").strip()
        if val:
            fields[key] = val
    for key in ("I2", "I3", "I4", "I5"):
        fields.setdefault(key, "")
    return fields


def _append_awg_v2_interface_params(
    lines: list[str],
    iface_params: dict[str, str],
    *,
    copied: set[str] | None = None,
    include_mtu: bool = True,
    include_empty_i_fields: bool = False,
) -> set[str]:
    """Порядок полей AWG 2.0: MTU → Jc..I5 (см. docs AmneziaWG 2.0 / amnezia-config-gen)."""
    seen = set(copied or ())
    if include_mtu:
        mtu = (iface_params.get("MTU") or DEFAULT_CLIENT_MTU).strip()
        if "MTU" not in seen:
            lines.append(f"MTU = {mtu}")
            seen.add("MTU")
    for key in AWG_V2_PARAM_ORDER:
        val = (iface_params.get(key) or "").strip()
        if val:
            lines.append(f"{key} = {val}")
            seen.add(key)
        elif include_empty_i_fields and key in {"I2", "I3", "I4", "I5"}:
            lines.append(f"{key} = ")
            seen.add(key)
    return seen


def _render_vpn_wg_ini(
    *,
    client_ip: str,
    client_private_key: str,
    server_public_key: str,
    psk: str,
    iface_params: dict[str, str],
    endpoint_host: str,
    endpoint_port: int,
) -> str:
    """WG ini для Amnezia vpn:// AWG 2.0 (DNS — плейсхолдеры $PRIMARY_DNS / $SECONDARY_DNS)."""
    lines = [
        "[Interface]",
        f"Address = {client_ip}/32",
        "DNS = $PRIMARY_DNS, $SECONDARY_DNS",
        f"PrivateKey = {client_private_key}",
    ]
    _append_awg_v2_interface_params(
        lines,
        iface_params,
        include_mtu=False,
        include_empty_i_fields=True,
    )
    lines.extend(
        [
            "",
            "[Peer]",
            f"PublicKey = {server_public_key}",
            f"PresharedKey = {psk}",
            f"Endpoint = {endpoint_host}:{endpoint_port}",
            "AllowedIPs = 0.0.0.0/0, ::/0",
            "PersistentKeepalive = 25",
            "",
        ]
    )
    return "\n".join(lines)


def _build_last_config_obj(
    *,
    wg_ini: str,
    client_ip: str,
    client_private_key: str,
    client_public_key: str,
    server_public_key: str,
    psk: str,
    iface_params: dict[str, str],
    endpoint_host: str,
    endpoint_port: int,
) -> dict[str, Any]:
    mtu = (iface_params.get("MTU") or DEFAULT_CLIENT_MTU).strip()
    awg_fields = _awg_param_fields(iface_params)
    last_obj: dict[str, Any] = {
        "config": wg_ini,
        "mtu": mtu,
        "port": endpoint_port,
        "hostName": endpoint_host,
        "client_ip": client_ip,
        "client_priv_key": client_private_key,
        "client_pub_key": client_public_key,
        "clientId": client_public_key,
        "psk_key": psk,
        "server_pub_key": server_public_key,
        "allowed_ips": ["0.0.0.0/0", "::/0"],
        "persistent_keep_alive": "25",
        **awg_fields,
    }
    return last_obj


def build_vpn_link(
    *,
    client_ip: str,
    client_private_key: str,
    client_public_key: str | None = None,
    server_public_key: str,
    psk: str,
    iface_params: dict[str, str],
    endpoint_host: str,
    endpoint_port: int,
    dns_primary: str,
    dns_secondary: str,
    description: str = "AmneziaWG",
) -> str:
    client_public = (client_public_key or "").strip() or _awg_pubkey(client_private_key)
    wg_ini = _render_vpn_wg_ini(
        client_ip=client_ip,
        client_private_key=client_private_key,
        server_public_key=server_public_key,
        psk=psk,
        iface_params=iface_params,
        endpoint_host=endpoint_host,
        endpoint_port=endpoint_port,
    )
    port_str = str(endpoint_port)
    last_obj = _build_last_config_obj(
        wg_ini=wg_ini,
        client_ip=client_ip,
        client_private_key=client_private_key,
        client_public_key=client_public,
        server_public_key=server_public_key,
        psk=psk,
        iface_params=iface_params,
        endpoint_host=endpoint_host,
        endpoint_port=endpoint_port,
    )
    awg_wrap: dict[str, Any] = {
        "last_config": json.dumps(last_obj, separators=(",", ":"), ensure_ascii=False),
        "isThirdPartyConfig": True,
        "port": port_str,
        "protocol_version": _detect_protocol_version(iface_params),
        "transport_proto": "udp",
        "subnet_address": _subnet_from_client_ip(client_ip),
        **_awg_param_fields(iface_params),
    }
    top: dict[str, Any] = {
        "dns1": dns_primary,
        "dns2": dns_secondary,
        "hostName": endpoint_host,
        "containers": [{"container": "amnezia-awg", "awg": awg_wrap}],
        "defaultContainer": "amnezia-awg",
        "description": description,
    }
    return encode_vpn_link(top)


def build_native_config(client_id: str, *, client_private_key: str, vpn_ip: str | None = None) -> str:
    client_id = (client_id or "").strip()
    if not client_id:
        raise ValueError(t("err.client_id_required"))

    conf = _read_file(AWG_CONF)
    client_ip = (vpn_ip or "").strip() or _peer_vpn_ip(conf, client_id)
    if not IP_RE.match(client_ip):
        raise ValueError(t("err.vpn_ip"))

    iface = _parse_interface(conf)
    server_public = _read_file(f"{AWG_DIR}/wireguard_server_public_key.key").strip()
    psk = _read_file(f"{AWG_DIR}/wireguard_psk.key").strip()
    ib = _inbound()
    return _render_client_config(
        client_ip=client_ip,
        client_private_key=client_private_key,
        server_public_key=server_public,
        psk=psk,
        iface_params=iface["params"],
        endpoint_host=ib["endpoint_host"],
        endpoint_port=iface["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )


def get_client_config(client_id: str) -> dict[str, Any]:
    client_id = (client_id or "").strip()
    private_key = ck.get_key(admin_dir(), client_id)
    if not private_key:
        raise LookupError("no_stored_key")

    conf = _read_file(AWG_CONF)
    vpn_ip = _peer_vpn_ip(conf, client_id)
    iface = _parse_interface(conf)
    server_public = _read_file(f"{AWG_DIR}/wireguard_server_public_key.key").strip()
    psk = _read_file(f"{AWG_DIR}/wireguard_psk.key").strip()
    ib = _inbound()
    native_config = _render_client_config(
        client_ip=vpn_ip,
        client_private_key=private_key,
        server_public_key=server_public,
        psk=psk,
        iface_params=iface["params"],
        endpoint_host=ib["endpoint_host"],
        endpoint_port=iface["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )
    vpn_link = build_vpn_link(
        client_ip=vpn_ip,
        client_private_key=private_key,
        client_public_key=client_id,
        server_public_key=server_public,
        psk=psk,
        iface_params=iface["params"],
        endpoint_host=ib["endpoint_host"],
        endpoint_port=iface["listen_port"],
        dns_primary=ib["dns_primary"],
        dns_secondary=ib["dns_secondary"],
    )
    return {
        "ok": True,
        "client_id": client_id,
        "vpn_ip": vpn_ip,
        "vpn_link": vpn_link,
        "native_config": native_config,
        "client_id_short": client_id[:16],
    }


def reissue_client(client_id: str, *, allocated_ips: set[str] | None = None) -> dict[str, Any]:
    """Rotate client keys in place: keep name + VPN IP, replace peer public key."""
    del allocated_ips  # kept for API compatibility; IP is preserved
    client_id = (client_id or "").strip()
    if not client_id:
        raise ValueError(t("err.client_id_required"))

    name = client_name_by_id(client_id)
    conf = _read_file(AWG_CONF)
    try:
        vpn_ip = _peer_vpn_ip(conf, client_id)
    except ValueError:
        vpn_ip = _vpn_ip_from_table(client_id)
    if not IP_RE.match(vpn_ip or ""):
        raise ValueError(t("err.reissue_vpn_ip"))

    iface = _parse_interface(conf)
    client_private = _awg_genkey()
    client_public = _awg_pubkey(client_private)
    server_public = _read_file(f"{AWG_DIR}/wireguard_server_public_key.key").strip()
    psk = _read_file(f"{AWG_DIR}/wireguard_psk.key").strip()

    try:
        conf, _ = _remove_peer(conf, client_id)
    except ValueError:
        pass
    # Ensure no leftover peer keeps this IP (failed key match / prior orphan).
    conf, removed_by_ip = _remove_peers_by_ip(conf, vpn_ip)
    for old_key in removed_by_ip:
        if old_key != client_id:
            _remove_clients_table_row(old_key)
            ck.delete_key(admin_dir(), old_key)
    conf = _append_peer(conf, client_public, psk, vpn_ip)
    _write_file(AWG_CONF, conf)
    _syncconf()

    _remove_clients_table_row(client_id)
    _upsert_clients_table_row(client_public, name, vpn_ip)
    ck.delete_key(admin_dir(), client_id)
    ck.save_key(admin_dir(), client_public, client_private)
    known_ids = _known_client_ids()
    conf = _read_file(AWG_CONF)
    conf, orphan_removed = _purge_orphan_peers(conf, known_ids)
    if orphan_removed:
        _write_file(AWG_CONF, conf)
        _syncconf()
    ck.prune_stale_keys(admin_dir(), known_ids)

    ib = _inbound()
    dns_primary = ib["dns_primary"]
    dns_secondary = ib["dns_secondary"]
    endpoint_host = ib["endpoint_host"]
    native_config = build_native_config(client_public, client_private_key=client_private, vpn_ip=vpn_ip)
    vpn_link = build_vpn_link(
        client_ip=vpn_ip,
        client_private_key=client_private,
        client_public_key=client_public,
        server_public_key=server_public,
        psk=psk,
        iface_params=iface["params"],
        endpoint_host=endpoint_host,
        endpoint_port=iface["listen_port"],
        dns_primary=dns_primary,
        dns_secondary=dns_secondary,
    )
    return {
        "ok": True,
        "client_name": name,
        "client_id": client_public,
        "previous_client_id": client_id,
        "vpn_ip": vpn_ip,
        "dns_primary": dns_primary,
        "dns_secondary": dns_secondary,
        "vpn_link": vpn_link,
        "native_config": native_config,
        "client_id_short": client_public[:16],
        "removed_orphan_peers": orphan_removed,
        "replaced_peer_keys": removed_by_ip,
    }


def _upsert_clients_table_row(public_key: str, name: str, client_ip: str) -> None:
    public_key = public_key.strip()
    name = name.strip()
    rows = _load_clients_table()
    updated = False
    new_rows: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        cid = str(row.get("clientId", "")).strip()
        user = row.get("userData") if isinstance(row.get("userData"), dict) else {}
        row_name = str(user.get("clientName", "")).strip()
        if row_name == name and cid != public_key:
            continue
        if cid == public_key:
            user = dict(user)
            user["clientName"] = name
            user["allowedIps"] = f"{client_ip}/32"
            user.setdefault("creationDate", datetime.now().strftime("%a %b %d %H:%M:%S %Y"))
            new_rows.append({"clientId": public_key, "userData": user})
            updated = True
            continue
        new_rows.append(row)
    if not updated:
        new_rows.append(
            {
                "clientId": public_key,
                "userData": {
                    "clientName": name,
                    "creationDate": datetime.now().strftime("%a %b %d %H:%M:%S %Y"),
                    "allowedIps": f"{client_ip}/32",
                },
            }
        )
    _save_clients_table(new_rows)


def _render_client_config(
    *,
    client_ip: str,
    client_private_key: str,
    server_public_key: str,
    psk: str,
    iface_params: dict[str, str],
    endpoint_host: str,
    endpoint_port: int,
    dns_primary: str,
    dns_secondary: str,
) -> str:
    lines = [
        "[Interface]",
        f"PrivateKey = {client_private_key}",
        f"Address = {client_ip}/32",
        f"DNS = {dns_primary}, {dns_secondary}",
    ]
    _append_awg_v2_interface_params(lines, iface_params)
    lines.extend(
        [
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
    return "\n".join(lines)


def _remove_peer(conf: str, public_key: str) -> tuple[str, str]:
    key = public_key.strip()
    if not key:
        raise ValueError(t("err.client_id_required"))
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


def _remove_clients_table_row(public_key: str) -> bool:
    rows = _load_clients_table()
    new_rows = [r for r in rows if str(r.get("clientId", "")).strip() != public_key.strip()]
    if len(new_rows) == len(rows):
        return False
    _save_clients_table(new_rows)
    return True


def _vpn_ip_from_table(client_id: str) -> str:
    client_id = (client_id or "").strip()
    for row in _load_clients_table():
        if str(row.get("clientId", "")).strip() != client_id:
            continue
        user = row.get("userData") if isinstance(row.get("userData"), dict) else {}
        allowed = str(user.get("allowedIps", "")).strip()
        if allowed:
            ip = cc._vpn_from_allowed(allowed)
            if IP_RE.match(ip):
                return ip
    return ""


def delete_client(client_id: str) -> dict[str, Any]:
    client_id = (client_id or "").strip()
    if not client_id:
        raise ValueError(t("err.client_id_required"))

    vpn_ip = _vpn_ip_from_table(client_id)
    conf = _read_file(AWG_CONF)
    peer_removed = False
    try:
        updated, removed_ip = _remove_peer(conf, client_id)
        if removed_ip:
            vpn_ip = removed_ip
        peer_removed = True
    except ValueError:
        updated = conf

    if peer_removed:
        _write_file(AWG_CONF, updated)
        _syncconf()

    table_removed = _remove_clients_table_row(client_id)
    if not peer_removed and not table_removed and not ck.get_key(admin_dir(), client_id):
        raise ValueError(t("err.client_not_found"))

    ck.delete_key(admin_dir(), client_id)
    known_ids = _known_client_ids()
    conf = _read_file(AWG_CONF)
    conf, orphan_removed = _purge_orphan_peers(conf, known_ids)
    if orphan_removed:
        _write_file(AWG_CONF, conf)
        _syncconf()
    ck.prune_stale_keys(admin_dir(), known_ids)

    return {
        "ok": True,
        "client_id": client_id,
        "vpn_ip": vpn_ip,
        "clients_table_removed": table_removed,
        "peer_removed": peer_removed,
        "removed_orphan_peers": orphan_removed,
    }


def create_client(name: str, *, allocated_ips: set[str] | None = None) -> dict[str, Any]:
    name = (name or "").strip()
    if not name:
        raise ValueError(t("err.client_name_required"))

    ib = _inbound()
    dns_primary = ib["dns_primary"]
    dns_secondary = ib["dns_secondary"]
    endpoint_host = ib["endpoint_host"]

    replaced_ids = _delete_clients_by_name(name)

    conf = _read_file(AWG_CONF)
    known_ids = _known_client_ids()
    conf, orphan_removed = _purge_orphan_peers(conf, known_ids)
    if orphan_removed:
        _write_file(AWG_CONF, conf)
        _syncconf()

    iface = _parse_interface(conf)
    allocated = allocated_ips if allocated_ips is not None else cc.parse_awg_peer_ips(conf)
    client_ip = _next_client_ip(allocated)

    client_private = _awg_genkey()
    client_public = _awg_pubkey(client_private)
    server_public = _read_file(f"{AWG_DIR}/wireguard_server_public_key.key").strip()
    psk = _read_file(f"{AWG_DIR}/wireguard_psk.key").strip()

    updated = _append_peer(conf, client_public, psk, client_ip)
    _write_file(AWG_CONF, updated)
    _syncconf()
    _upsert_clients_table_row(client_public, name, client_ip)
    ck.save_key(admin_dir(), client_public, client_private)
    ck.prune_stale_keys(admin_dir(), _known_client_ids())

    native_config = build_native_config(client_public, client_private_key=client_private, vpn_ip=client_ip)
    vpn_link = build_vpn_link(
        client_ip=client_ip,
        client_private_key=client_private,
        client_public_key=client_public,
        server_public_key=server_public,
        psk=psk,
        iface_params=iface["params"],
        endpoint_host=endpoint_host,
        endpoint_port=iface["listen_port"],
        dns_primary=dns_primary,
        dns_secondary=dns_secondary,
    )

    return {
        "ok": True,
        "client_name": name,
        "client_id": client_public,
        "vpn_ip": client_ip,
        "dns_primary": dns_primary,
        "dns_secondary": dns_secondary,
        "vpn_link": vpn_link,
        "native_config": native_config,
        "replaced_client_ids": replaced_ids,
        "removed_orphan_peers": orphan_removed,
        "client_id_short": client_public[:16],
    }