"""Рендер Amnezia vpn:// и native WG conf."""

import json
from typing import Any

from app.clients.amnezia_vpn_link_codec import encode_vpn_link
from app.i18n import t


def _ac():
    from app.clients import amnezia_clients as ac
    return ac

def _subnet_from_client_ip(client_ip: str) -> str:
    parts = (client_ip or "").strip().split(".")
    if len(parts) == 4:
        return ".".join(parts[:3] + ["0"])
    return "10.8.1.0"


def _awg_param_fields(iface_params: dict[str, str]) -> dict[str, str]:
    fields: dict[str, str] = {}
    for key in _ac().AWG_V2_PARAM_ORDER:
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
        mtu = (iface_params.get("MTU") or _ac().DEFAULT_CLIENT_MTU).strip()
        if "MTU" not in seen:
            lines.append(f"MTU = {mtu}")
            seen.add("MTU")
    for key in _ac().AWG_V2_PARAM_ORDER:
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
    mtu = (iface_params.get("MTU") or _ac().DEFAULT_CLIENT_MTU).strip()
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
    client_public = (client_public_key or "").strip() or _ac()._awg_pubkey(client_private_key)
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
        "protocol_version": _ac()._detect_protocol_version(iface_params),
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


