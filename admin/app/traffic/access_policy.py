"""LAN ACL (за пиром-шлюзом) + admin UI allowlist + peer isolation."""

import ipaddress
import json
import os
import re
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
    "lans": [],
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


def _normalize_lan_entry(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    cidr = _valid_cidr(str(raw.get("cidr") or ""))
    if not cidr:
        return None
    gateway_raw = str(raw.get("gateway") or "").strip()
    gateway = _valid_ip(gateway_raw) or ""
    return {
        "gateway": gateway,
        "cidr": cidr,
        "allow": _uniq_ips(list(raw.get("allow") or [])),
    }


def _legacy_to_lans(raw: dict[str, Any], defaults: dict[str, str]) -> list[dict[str, Any]]:
    """Старый lan_cidr + lan_allow → одна запись без gateway."""
    cidr = _valid_cidr(str(raw.get("lan_cidr") or defaults["lan_cidr"])) or defaults["lan_cidr"]
    allow = _uniq_ips(list(raw.get("lan_allow") or []))
    if not allow and not raw.get("lan_cidr"):
        return []
    return [{"gateway": "", "cidr": cidr, "allow": allow}]


def _flatten_lans(lans: list[dict[str, Any]], defaults: dict[str, str]) -> tuple[str, list[str]]:
    """Совместимые lan_cidr / lan_allow для старых читателей."""
    if not lans:
        return defaults["lan_cidr"], []
    allow: list[str] = []
    seen: set[str] = set()
    for lan in lans:
        for ip in lan.get("allow") or []:
            if ip not in seen:
                seen.add(ip)
                allow.append(ip)
    allow = sorted(allow, key=_ip_sort_key)
    return str(lans[0]["cidr"]), allow


def normalize_policy(data: dict[str, Any] | None) -> dict[str, Any]:
    raw = data if isinstance(data, dict) else {}
    defaults = network_defaults()
    vpn_subnet = _valid_cidr(str(raw.get("vpn_subnet") or defaults["vpn_subnet"])) or defaults["vpn_subnet"]
    admin_vip = _valid_ip(str(raw.get("admin_vip") or defaults["admin_vip"])) or defaults["admin_vip"]
    adguard_vip = _valid_ip(str(raw.get("adguard_vip") or defaults["adguard_vip"])) or defaults["adguard_vip"]
    adguard_real = _valid_ip(str(raw.get("adguard_real") or defaults["adguard_real"])) or defaults["adguard_real"]

    lans: list[dict[str, Any]] = []
    raw_lans = raw.get("lans")
    if isinstance(raw_lans, list):
        seen_cidr: set[str] = set()
        seen_gw: set[str] = set()
        for item in raw_lans:
            entry = _normalize_lan_entry(item)
            if not entry:
                continue
            if entry["cidr"] in seen_cidr:
                continue
            gw = entry["gateway"]
            if gw and gw in seen_gw:
                continue
            seen_cidr.add(entry["cidr"])
            if gw:
                seen_gw.add(gw)
            lans.append(entry)
    else:
        lans = _legacy_to_lans(raw, defaults)

    lan_cidr, lan_allow = _flatten_lans(lans, defaults)
    return {
        "lans": lans,
        "lan_cidr": lan_cidr,
        "lan_allow": lan_allow,
        "vpn_subnet": vpn_subnet,
        "admin_vip": admin_vip,
        "adguard_vip": adguard_vip,
        "adguard_real": adguard_real,
        "admin_ips": _uniq_ips(list(raw.get("admin_ips") or [])),
        "peer_isolation": bool(raw.get("peer_isolation", True)),
    }


def read_policy(admin_dir: Path) -> dict[str, Any]:
    path = policy_path(admin_dir)
    if not path.exists():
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


def set_gateway_lan(admin_dir: Path, gateway_vpn_ip: str, cidr: str | None) -> dict[str, Any]:
    """Объявить/снять локальную сеть за пиром-шлюзом."""
    gw = _valid_ip(gateway_vpn_ip)
    if not gw:
        raise ValueError(t("err.vpn_ip"))
    policy = read_policy(admin_dir)
    lans = [dict(x) for x in policy.get("lans") or []]
    rest = [x for x in lans if x.get("gateway") != gw]
    next_cidr = (cidr or "").strip()
    if not next_cidr:
        policy["lans"] = rest
        return write_policy(admin_dir, policy)
    parsed = _valid_cidr(next_cidr)
    if not parsed:
        raise ValueError(t("err.lan_cidr"))
    prev = next((x for x in lans if x.get("gateway") == gw), None)
    allow = set(prev.get("allow") or []) if prev else set()
    kept: list[dict[str, Any]] = []
    for other in rest:
        if other.get("cidr") == parsed and not other.get("gateway"):
            # legacy-запись без gateway — забираем allow
            allow |= set(other.get("allow") or [])
            continue
        if other.get("cidr") == parsed:
            raise ValueError(t("err.lan_cidr_taken"))
        kept.append(other)
    kept.append(
        {
            "gateway": gw,
            "cidr": parsed,
            "allow": sorted(allow, key=_ip_sort_key),
        }
    )
    policy["lans"] = kept
    return write_policy(admin_dir, policy)


def set_lan_for_client(
    admin_dir: Path,
    vpn_ip: str,
    enabled: bool,
    *,
    gateway: str | None = None,
) -> dict[str, Any]:
    """Включить/выключить доступ клиента к LAN за gateway."""
    ip = _valid_ip(vpn_ip)
    if not ip:
        raise ValueError(t("err.vpn_ip"))
    policy = read_policy(admin_dir)
    lans = [dict(x) for x in policy.get("lans") or []]
    if not lans:
        if enabled:
            raise ValueError(t("err.lan_gateway_required"))
        return write_policy(admin_dir, policy)

    gw = _valid_ip(gateway or "") or ""
    if enabled:
        if not gw:
            # Legacy: один LAN без gateway — allow в первую запись
            if len(lans) == 1 and not lans[0].get("gateway"):
                allow = set(lans[0].get("allow") or [])
                allow.add(ip)
                lans[0]["allow"] = sorted(allow, key=_ip_sort_key)
                policy["lans"] = lans
                return write_policy(admin_dir, policy)
            raise ValueError(t("err.lan_gateway_required"))
        target = next((x for x in lans if x.get("gateway") == gw), None)
        if target is None:
            # Gateway ещё не объявил CIDR — ищем legacy без gateway или ошибка
            orphan = next((x for x in lans if not x.get("gateway")), None)
            if orphan is not None and len(lans) == 1:
                orphan["gateway"] = gw
                target = orphan
            else:
                raise ValueError(t("err.lan_gateway_unknown"))
        allow = set(target.get("allow") or [])
        allow.add(ip)
        target["allow"] = sorted(allow, key=_ip_sort_key)
        policy["lans"] = lans
        return write_policy(admin_dir, policy)

    # disable: снять со всех (или только с указанного gateway)
    for lan in lans:
        if gw and lan.get("gateway") != gw:
            continue
        allow = set(lan.get("allow") or [])
        allow.discard(ip)
        lan["allow"] = sorted(allow, key=_ip_sort_key)
    policy["lans"] = lans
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


def lan_access_snapshot(policy: dict[str, Any]) -> dict[str, Any]:
    """Снимок для UI/API."""
    p = normalize_policy(policy)
    return {
        "cidr": p.get("lan_cidr") or "",
        "allow": list(p.get("lan_allow") or []),
        "lans": list(p.get("lans") or []),
    }


def gateway_cidrs(policy: dict[str, Any]) -> dict[str, str]:
    """vpn_ip gateway → cidr."""
    out: dict[str, str] = {}
    for lan in normalize_policy(policy).get("lans") or []:
        gw = str(lan.get("gateway") or "")
        cidr = str(lan.get("cidr") or "")
        if gw and cidr:
            out[gw] = cidr
    return out


_ALLOWED_IPS_RE = re.compile(
    r"(?im)^(\s*AllowedIPs\s*=\s*)(.+?)(\s*)$",
)
_PEER_SPLIT_RE = re.compile(r"(?m)(?=^\[Peer\])")


def patch_peer_allowed_ips(conf: str, vpn_ip: str, extra_cidrs: list[str]) -> tuple[str, bool]:
    """Выставить AllowedIPs = vpn_ip/32[, cidrs] у пира с этим /32. Вернуть (conf, changed)."""
    ip = _valid_ip(vpn_ip)
    if not ip:
        return conf, False
    wanted = [f"{ip}/32"]
    for raw in extra_cidrs:
        c = _valid_cidr(raw)
        if c and c not in wanted:
            wanted.append(c)
    new_line = ", ".join(wanted)
    parts = _PEER_SPLIT_RE.split(conf)
    if len(parts) < 2:
        return conf, False
    changed = False
    out = [parts[0]]
    needle = f"{ip}/32"
    for block in parts[1:]:
        if needle not in block:
            out.append(block)
            continue
        m = _ALLOWED_IPS_RE.search(block)
        if not m:
            out.append(block)
            continue
        old = m.group(2).strip()
        if old == new_line:
            out.append(block)
            continue
        block = _ALLOWED_IPS_RE.sub(rf"\g<1>{new_line}\g<3>", block, count=1)
        changed = True
        out.append(block)
    return "".join(out), changed


def apply_gateway_allowed_ips(conf: str, gateway_cidrs: dict[str, str]) -> tuple[str, bool]:
    """Для каждого пира: AllowedIPs = /32[, lan] если пир — gateway, иначе только /32 (снять старый LAN)."""
    parts = _PEER_SPLIT_RE.split(conf)
    if len(parts) < 2:
        return conf, False
    changed = False
    out = [parts[0]]
    for block in parts[1:]:
        m = _ALLOWED_IPS_RE.search(block)
        if not m:
            out.append(block)
            continue
        tokens = [t.strip() for t in m.group(2).split(",") if t.strip()]
        host = next((t for t in tokens if t.endswith("/32")), "")
        if not host:
            out.append(block)
            continue
        vpn_ip = host[:-3]
        extras: list[str] = []
        lan = gateway_cidrs.get(vpn_ip)
        if lan:
            c = _valid_cidr(lan)
            if c:
                extras.append(c)
        # сохранить чужие non-/32, которые не выглядят как наши прежние LAN-замены:
        # при наличии gateway_cidrs values — всё равно сбрасываем non-/32 к /32[+lan]
        new_tokens = [host, *extras]
        new_line = ", ".join(new_tokens)
        if m.group(2).strip() == new_line:
            out.append(block)
            continue
        block = _ALLOWED_IPS_RE.sub(rf"\g<1>{new_line}\g<3>", block, count=1)
        changed = True
        out.append(block)
    return "".join(out), changed


def strip_managed_lan_cidrs(conf: str, managed_cidrs: set[str]) -> tuple[str, bool]:
    """Убрать managed LAN CIDR из AllowedIPs пиров, оставить /32."""
    if not managed_cidrs:
        return conf, False
    parts = _PEER_SPLIT_RE.split(conf)
    if len(parts) < 2:
        return conf, False
    changed = False
    out = [parts[0]]
    for block in parts[1:]:
        m = _ALLOWED_IPS_RE.search(block)
        if not m:
            out.append(block)
            continue
        tokens = [t.strip() for t in m.group(2).split(",") if t.strip()]
        kept: list[str] = []
        removed = False
        for tok in tokens:
            if tok in managed_cidrs:
                removed = True
                continue
            kept.append(tok)
        if not removed:
            out.append(block)
            continue
        if not kept:
            out.append(block)
            continue
        new_line = ", ".join(kept)
        block = _ALLOWED_IPS_RE.sub(rf"\g<1>{new_line}\g<3>", block, count=1)
        changed = True
        out.append(block)
    return "".join(out), changed


def build_apply_script(
    policy: dict[str, Any],
    *,
    enable_lan: bool = True,
    iface_by_gateway: dict[str, str] | None = None,
) -> str:
    """Shell applied inside amnezia netns (docker exec … sh)."""
    p = normalize_policy(policy)
    lans = list(p.get("lans") or [])
    admin_ips = p["admin_ips"]
    peer_iso = p["peer_isolation"]
    vpn_subnet = p["vpn_subnet"]
    admin_vip = p["admin_vip"]
    adguard_vip = p["adguard_vip"]
    adguard_real = p["adguard_real"]
    ifaces = iface_by_gateway or {}
    lines = [
        "set -e",
        f'VPN_SUBNET="{vpn_subnet}"',
        f'ADMIN_VIP="{admin_vip}"',
        f'ADGUARD_VIP="{adguard_vip}"',
        f'ADGUARD_REAL="{adguard_real}"',
        'IFACE_PLAIN="wg-plain"',
        'IFACE_AWG="awg0"',
        "",
        "drop_chain() {",
        '  name="$1"',
        "  iptables -D FORWARD -j \"$name\" 2>/dev/null || true",
        "  iptables -D INPUT -j \"$name\" 2>/dev/null || true",
        "  # remove per-CIDR jumps (legacy + multi-LAN)",
        "  while iptables -S FORWARD 2>/dev/null | grep -q \" -j $name\"; do",
        "    rule=$(iptables -S FORWARD 2>/dev/null | grep \" -j $name\" | head -n1 | sed 's/^-A /-D /')",
        '    [ -n "$rule" ] || break',
        '    eval iptables $rule 2>/dev/null || break',
        "  done",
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
    if enable_lan and lans:
        lines += [
            "iptables -N TO_LAN_ACL 2>/dev/null || iptables -F TO_LAN_ACL",
        ]
        for lan in lans:
            cidr = str(lan["cidr"])
            gw = str(lan.get("gateway") or "")
            iface = ifaces.get(gw) if gw else None
            if not iface:
                iface = "wg-plain"
            allow = list(lan.get("allow") or [])
            lines += [
                f'LAN_CIDR="{cidr}"',
                f'LAN_IFACE="{iface}"',
                'ip route replace "$LAN_CIDR" dev "$LAN_IFACE" 2>/dev/null || true',
                'ip rule del to "$LAN_CIDR" lookup main priority 55 2>/dev/null || true',
                'ip rule add to "$LAN_CIDR" lookup main priority 55 2>/dev/null || true',
                'ip route replace "$LAN_CIDR" dev "$LAN_IFACE" table 100 2>/dev/null || true',
                'iptables -D FORWARD -d "$LAN_CIDR" -i awg0 -j TO_LAN_ACL 2>/dev/null || true',
                'iptables -D FORWARD -d "$LAN_CIDR" -i wg-plain -j TO_LAN_ACL 2>/dev/null || true',
                'iptables -I FORWARD 1 -d "$LAN_CIDR" -i awg0 -j TO_LAN_ACL',
                'iptables -I FORWARD 1 -d "$LAN_CIDR" -i wg-plain -j TO_LAN_ACL',
            ]
            if gw:
                lines += [
                    f'GW_HOST="{gw}/32"',
                    'iptables -D FORWARD -d "$GW_HOST" -i awg0 -j TO_LAN_ACL 2>/dev/null || true',
                    'iptables -D FORWARD -d "$GW_HOST" -i wg-plain -j TO_LAN_ACL 2>/dev/null || true',
                    'iptables -I FORWARD 1 -d "$GW_HOST" -i awg0 -j TO_LAN_ACL',
                    'iptables -I FORWARD 1 -d "$GW_HOST" -i wg-plain -j TO_LAN_ACL',
                    'iptables -t nat -C POSTROUTING -s "$VPN_SUBNET" -d "$GW_HOST" -o "$LAN_IFACE" -j RETURN 2>/dev/null || '
                    'iptables -t nat -I POSTROUTING 1 -s "$VPN_SUBNET" -d "$GW_HOST" -o "$LAN_IFACE" -j RETURN',
                ]
            for ip in allow:
                lines.append(f'iptables -A TO_LAN_ACL -s {ip}/32 -d {cidr} -j ACCEPT')
                if gw:
                    lines.append(f"iptables -A TO_LAN_ACL -s {ip}/32 -d {gw}/32 -j ACCEPT")
            lines += [
                'iptables -t nat -C POSTROUTING -d "$LAN_CIDR" -o "$LAN_IFACE" -j RETURN 2>/dev/null || '
                'iptables -t nat -I POSTROUTING 1 -d "$LAN_CIDR" -o "$LAN_IFACE" -j RETURN',
            ]
        lines.append("iptables -A TO_LAN_ACL -j DROP")
        summary = ";".join(
            f"{x.get('gateway') or '-'}:{x['cidr']}:allow={','.join(x.get('allow') or [])}" for x in lans
        )
        lines.append(f'echo "access-policy: lans={summary}"')
    elif enable_lan:
        lines.append('echo "access-policy: LAN ACL empty (no lans)"')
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
        'echo "access-policy: admins='
        + ",".join(admin_ips)
        + f' peer_iso={str(peer_iso).lower()}"',
    ]
    return "\n".join(lines) + "\n"
