"""LAN ACL + admin UI allowlist + peer isolation (persisted under sing-box/admin)."""

import ipaddress
import json
import os
from pathlib import Path
from typing import Any

from app.config.settings import settings
from app.i18n import t

POLICY_FILE = "access_policy.json"

# Module-level aliases for tests / callers; resolved from settings (env).
DEFAULT_LAN_CIDR = settings.default_lan_cidr
DEFAULT_VPN_SUBNET = settings.vpn_subnet
ADMIN_VIP = settings.admin_vip
ADGUARD_VIP = settings.adguard_vip
ADGUARD_REAL = settings.adguard_real

DEFAULT_POLICY: dict[str, Any] = {
    "lan_cidr": DEFAULT_LAN_CIDR,
    "lan_allow": [],
    "admin_ips": [],
    "peer_isolation": True,
}


def network_defaults() -> dict[str, str]:
    """Env/settings defaults (fresh each call so tests can monkeypatch settings)."""
    return {
        "lan_cidr": settings.default_lan_cidr.strip(),
        "vpn_subnet": settings.vpn_subnet.strip(),
        "admin_vip": settings.admin_vip.strip(),
        "adguard_vip": settings.adguard_vip.strip(),
        "adguard_real": settings.adguard_real.strip(),
    }


def policy_path(admin_dir: Path) -> Path:
    return admin_dir / POLICY_FILE


def _valid_ip(raw: str) -> str | None:
    value = (raw or "").strip()
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None


def _valid_cidr(raw: str) -> str | None:
    value = (raw or "").strip()
    try:
        return str(ipaddress.ip_network(value, strict=False))
    except ValueError:
        return None


def _ip_sort_key(ip: str) -> tuple[int, ...]:
    try:
        return tuple(int(p) for p in ip.split("."))
    except ValueError:
        return (999,)


def _uniq_ips(values: list[Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values or []:
        ip = _valid_ip(str(raw))
        if not ip or ip in seen:
            continue
        seen.add(ip)
        out.append(ip)
    return sorted(out, key=_ip_sort_key)


def normalize_policy(data: dict[str, Any] | None) -> dict[str, Any]:
    raw = data if isinstance(data, dict) else {}
    defaults = network_defaults()
    lan_cidr = _valid_cidr(str(raw.get("lan_cidr") or defaults["lan_cidr"])) or defaults["lan_cidr"]
    vpn_subnet = _valid_cidr(str(raw.get("vpn_subnet") or defaults["vpn_subnet"])) or defaults["vpn_subnet"]
    admin_vip = _valid_ip(str(raw.get("admin_vip") or defaults["admin_vip"])) or defaults["admin_vip"]
    adguard_vip = _valid_ip(str(raw.get("adguard_vip") or defaults["adguard_vip"])) or defaults["adguard_vip"]
    adguard_real = _valid_ip(str(raw.get("adguard_real") or defaults["adguard_real"])) or defaults["adguard_real"]
    return {
        "lan_cidr": lan_cidr,
        "vpn_subnet": vpn_subnet,
        "admin_vip": admin_vip,
        "adguard_vip": adguard_vip,
        "adguard_real": adguard_real,
        "lan_allow": _uniq_ips(list(raw.get("lan_allow") or [])),
        "admin_ips": _uniq_ips(list(raw.get("admin_ips") or [])),
        "peer_isolation": bool(raw.get("peer_isolation", True)),
    }


def read_policy(admin_dir: Path) -> dict[str, Any]:
    path = policy_path(admin_dir)
    if not path.exists():
        # First boot: keep empty allowlists (operator toggles clients); CIDR default.
        return write_policy(admin_dir, dict(DEFAULT_POLICY))
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return dict(DEFAULT_POLICY)
    return normalize_policy(data if isinstance(data, dict) else {})


def write_policy(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    normalized = normalize_policy(body)
    path = policy_path(admin_dir)
    path.write_text(json.dumps(normalized, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return normalized


def set_lan_for_client(admin_dir: Path, vpn_ip: str, enabled: bool) -> dict[str, Any]:
    ip = _valid_ip(vpn_ip)
    if not ip:
        raise ValueError(t("err.vpn_ip"))
    policy = read_policy(admin_dir)
    allow = set(policy["lan_allow"])
    if enabled:
        allow.add(ip)
    else:
        allow.discard(ip)
    policy["lan_allow"] = sorted(allow, key=_ip_sort_key)
    return write_policy(admin_dir, policy)


def set_admin_for_client(admin_dir: Path, vpn_ip: str, enabled: bool) -> dict[str, Any]:
    ip = _valid_ip(vpn_ip)
    if not ip:
        raise ValueError(t("err.vpn_ip"))
    policy = read_policy(admin_dir)
    admins = set(policy["admin_ips"])
    if enabled:
        admins.add(ip)
    else:
        admins.discard(ip)
    policy["admin_ips"] = sorted(admins, key=_ip_sort_key)
    return write_policy(admin_dir, policy)


def build_apply_script(policy: dict[str, Any], *, enable_lan: bool = True) -> str:
    """Shell applied inside amnezia netns (docker exec … sh)."""
    p = normalize_policy(policy)
    lan_cidr = p["lan_cidr"]
    lan_allow = p["lan_allow"]
    admin_ips = p["admin_ips"]
    peer_iso = p["peer_isolation"]
    vpn_subnet = p["vpn_subnet"]
    admin_vip = p["admin_vip"]
    adguard_vip = p["adguard_vip"]
    adguard_real = p["adguard_real"]
    lines = [
        "set -e",
        f'LAN_CIDR="{lan_cidr}"',
        f'VPN_SUBNET="{vpn_subnet}"',
        f'ADMIN_VIP="{admin_vip}"',
        f'ADGUARD_VIP="{adguard_vip}"',
        f'ADGUARD_REAL="{adguard_real}"',
        'IFACE_PLAIN="wg-plain"',
        "",
        "drop_chain() {",
        '  name="$1"',
        "  iptables -D FORWARD -j \"$name\" 2>/dev/null || true",
        "  iptables -D INPUT -j \"$name\" 2>/dev/null || true",
        "  iptables -D FORWARD -d \"$LAN_CIDR\" -i awg0 -j \"$name\" 2>/dev/null || true",
        "  iptables -F \"$name\" 2>/dev/null || true",
        "  iptables -X \"$name\" 2>/dev/null || true",
        "}",
        "",
        "# --- peer isolation ---",
        'drop_chain TO_PEER_ISO',
    ]
    if peer_iso:
        lines += [
            "iptables -N TO_PEER_ISO 2>/dev/null || iptables -F TO_PEER_ISO",
            "iptables -I FORWARD 1 -j TO_PEER_ISO",
            'iptables -A TO_PEER_ISO -i awg0 -o awg0 -s "$VPN_SUBNET" -d "$VPN_SUBNET" -j DROP',
        ]
    lines += ["", "# --- LAN ACL ---", "drop_chain TO_LAN_ACL"]
    if enable_lan:
        lines += [
            "iptables -N TO_LAN_ACL 2>/dev/null || iptables -F TO_LAN_ACL",
            'ip route replace "$LAN_CIDR" dev "$IFACE_PLAIN" 2>/dev/null || true',
            'ip rule del to "$LAN_CIDR" lookup main priority 55 2>/dev/null || true',
            'ip rule add to "$LAN_CIDR" lookup main priority 55 2>/dev/null || true',
            'ip route replace "$LAN_CIDR" dev "$IFACE_PLAIN" table 100 2>/dev/null || true',
            'iptables -D FORWARD -d "$LAN_CIDR" -i awg0 -j TO_LAN_ACL 2>/dev/null || true',
            'iptables -I FORWARD 1 -d "$LAN_CIDR" -i awg0 -j TO_LAN_ACL',
        ]
        for ip in lan_allow:
            lines.append(f'iptables -A TO_LAN_ACL -s {ip}/32 -j ACCEPT')
        lines.append("iptables -A TO_LAN_ACL -j DROP")
        lines += [
            'iptables -t nat -C POSTROUTING -d "$LAN_CIDR" -o "$IFACE_PLAIN" -j RETURN 2>/dev/null || '
            'iptables -t nat -I POSTROUTING 1 -d "$LAN_CIDR" -o "$IFACE_PLAIN" -j RETURN',
        ]
    else:
        lines.append('echo "access-policy: LAN ACL skipped (ENABLE_LAN_ACCESS=0)"')
    lines += [
        "",
        "# --- admin UI / AdGuard allowlist ---",
        "drop_chain TO_ADMIN_ACL",
        "iptables -N TO_ADMIN_ACL 2>/dev/null || iptables -F TO_ADMIN_ACL",
        # INPUT: admin VIP :8088 (same netns). FORWARD: AdGuard after DNAT to real IP.
        # WAN→:8088 (published) is NOT -i awg0, so ACL does not block first-install bootstrap.
        "iptables -I INPUT 1 -j TO_ADMIN_ACL",
        "iptables -I FORWARD 1 -j TO_ADMIN_ACL",
        "iptables -A TO_ADMIN_ACL -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN",
        # DNS stays open for all VPN clients (pre- and post-DNAT)
        'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_VIP" -p udp --dport 53 -j RETURN',
        'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_VIP" -p tcp --dport 53 -j RETURN',
        'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_REAL" -p udp --dport 53 -j RETURN',
        'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_REAL" -p tcp --dport 53 -j RETURN',
    ]
    # Bootstrap: empty admin_ips → UI open to all VPN (first install).
    # After ≥1 admin IP: deny-by-default for :8088 / AdGuard :3000.
    if admin_ips:
        for ip in admin_ips:
            lines.append(
                f'iptables -A TO_ADMIN_ACL -i awg0 -s {ip}/32 -d "$ADMIN_VIP" -p tcp --dport 8088 -j RETURN'
            )
            lines.append(
                f'iptables -A TO_ADMIN_ACL -i awg0 -s {ip}/32 -d "$ADGUARD_VIP" -p tcp --dport 3000 -j RETURN'
            )
            lines.append(
                f'iptables -A TO_ADMIN_ACL -i awg0 -s {ip}/32 -d "$ADGUARD_REAL" -p tcp --dport 3000 -j RETURN'
            )
        lines += [
            'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADMIN_VIP" -p tcp --dport 8088 -j DROP',
            'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_VIP" -p tcp --dport 3000 -j DROP',
            'iptables -A TO_ADMIN_ACL -i awg0 -d "$ADGUARD_REAL" -p tcp --dport 3000 -j DROP',
        ]
    else:
        lines.append(
            'echo "access-policy: admin_ips empty — bootstrap, UI open to VPN (toggle admin on a client)"'
        )
    lines += [
        'echo "access-policy: lan=$LAN_CIDR allow=' + ",".join(lan_allow) + f' admins={",".join(admin_ips)} peer_iso={str(peer_iso).lower()}"',
    ]
    return "\n".join(lines) + "\n"
