"""Per-client traffic blocking: sing-box rules + nDPI iptables (xt_ndpi на хосте)."""
import re
from typing import Any

from app.i18n import t
from app.traffic import ndpi_protocols as np

_IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")

BLOCK_CATEGORIES: dict[str, dict[str, Any]] = {
    "bittorrent": {
        "id": "bittorrent",
        "label": "BitTorrent / P2P",
        "ndpi_proto": "bittorrent",
        "rules": [
            {"network": ["tcp", "udp"], "port_range": ["6881:6999", "51413", "6969", "8999", "36523"]},
        ],
    },
    "edonkey": {
        "id": "edonkey",
        "label": "eDonkey / eMule",
        "ndpi_proto": "edonkey",
        "rules": [
            {"network": ["tcp", "udp"], "port_range": ["4662", "4672", "4665"]},
        ],
    },
    "direct_connect": {
        "id": "direct_connect",
        "label": "DC++",
        "ndpi_proto": "directconnect",
        "rules": [
            {"network": ["tcp", "udp"], "port_range": ["411:412", "1411", "2411"]},
        ],
    },
    "quic": {
        "id": "quic",
        "label": "QUIC",
        "ndpi_proto": "quic",
        "rules": [
            {"protocol": ["quic"]},
        ],
    },
    "tor": {
        "id": "tor",
        "label": "Tor",
        "ndpi_proto": "tor",
        "rules": [
            {"network": ["tcp"], "port_range": ["9001", "9030", "9050:9051", "9150", "9190", "9261"]},
        ],
    },
}

_NDPI_TO_CATEGORY = {
    spec["ndpi_proto"]: cat_id for cat_id, spec in BLOCK_CATEGORIES.items() if spec.get("ndpi_proto")
}


def block_catalog() -> list[dict[str, str]]:
    """Quick preset chips in the block modal."""
    return [
        {"id": item["id"], "label": item["label"], "hint": t(f"block.hint.{item['id']}")}
        for item in BLOCK_CATEGORIES.values()
    ]


def ndpi_catalog() -> list[dict[str, str]]:
    return np.protocol_catalog()


def normalize_blocks(items: list[Any]) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    valid_protos = set(np.protocol_ids())
    for item in items or []:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if not vpn_ip or not _IP_RE.match(vpn_ip) or vpn_ip in seen:
            continue
        protos: list[str] = []
        for raw in item.get("protocols", []):
            key = str(raw).strip().lower()
            if key in valid_protos and key not in protos:
                protos.append(key)
        seen.add(vpn_ip)
        if protos:
            cleaned.append({"vpn_ip": vpn_ip, "protocols": sorted(protos)})
    cleaned.sort(key=lambda row: row["vpn_ip"])
    return cleaned


def blocks_by_vpn(blocks: list[dict[str, Any]]) -> dict[str, list[str]]:
    return {row["vpn_ip"]: list(row.get("protocols", [])) for row in normalize_blocks(blocks)}


def _normalize_port_range(ports: list[str]) -> list[str]:
    """sing-box requires port ranges; single ports must be N:N."""
    out: list[str] = []
    for raw in ports:
        item = str(raw).strip()
        if not item:
            continue
        if ":" in item:
            out.append(item)
        else:
            out.append(f"{item}:{item}")
    return out


def _singbox_rules_for_protocols(vpn_ip: str, protocols: list[str]) -> list[dict[str, Any]]:
    rules: list[dict[str, Any]] = []
    applied_cats: set[str] = set()
    for proto in protocols:
        cat = _NDPI_TO_CATEGORY.get(proto)
        if not cat or cat in applied_cats:
            continue
        applied_cats.add(cat)
        spec = BLOCK_CATEGORIES.get(cat)
        if not spec:
            continue
        for matcher in spec.get("rules", []):
            rule: dict[str, Any] = {
                "_admin": True,
                "_admin_traffic": True,
                "source_ip_cidr": [f"{vpn_ip}/32"],
                "action": "reject",
                "method": "default",
            }
            rule.update(matcher)
            if rule.get("port_range"):
                rule["port_range"] = _normalize_port_range(rule["port_range"])
            rules.append(rule)
    return rules


def build_traffic_block_rules(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rules: list[dict[str, Any]] = []
    for row in normalize_blocks(blocks):
        rules.extend(_singbox_rules_for_protocols(row["vpn_ip"], row.get("protocols", [])))
    return rules


_DOMAIN_RE = re.compile(
    r"^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$"
)


def _normalize_site_domain(raw: str) -> str | None:
    """Geo-like: leading '.' = apex + subdomains; otherwise exact host."""
    s = str(raw or "").strip().lower()
    if not s or s.startswith("#"):
        return None
    if " " in s or "/" in s or ":" in s:
        return None
    suffix = s.startswith(".")
    host = s.lstrip(".")
    if not host or not _DOMAIN_RE.match(host):
        return None
    return f".{host}" if suffix else host


def normalize_site_blocks(items: list[Any]) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if not vpn_ip or not _IP_RE.match(vpn_ip) or vpn_ip in seen:
            continue
        domains: list[str] = []
        domain_seen: set[str] = set()
        for raw in item.get("domains", []):
            dom = _normalize_site_domain(raw)
            if not dom or dom in domain_seen:
                continue
            domain_seen.add(dom)
            domains.append(dom)
        seen.add(vpn_ip)
        if domains:
            cleaned.append({"vpn_ip": vpn_ip, "domains": sorted(domains)})
    cleaned.sort(key=lambda row: row["vpn_ip"])
    return cleaned


def site_blocks_by_vpn(site_blocks: list[dict[str, Any]]) -> dict[str, list[str]]:
    return {row["vpn_ip"]: list(row.get("domains", [])) for row in normalize_site_blocks(site_blocks)}


def build_site_block_rules(site_blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Build sing-box reject rules for per-client site blocks.

    Storage: ``example.com`` = exact host; ``.example.com`` = apex + subdomains.
    sing-box 1.9+: ``domain_suffix: [".x"]`` does NOT match apex ``x`` — only
    hosts that end with ``.x``. Mirror domain_routes: explicit ``domain`` + dotted suffix.
    """
    rules: list[dict[str, Any]] = []
    for row in normalize_site_blocks(site_blocks):
        vpn_ip = row["vpn_ip"]
        for dom in row.get("domains", []):
            rule: dict[str, Any] = {
                "_admin": True,
                "_admin_site_block": True,
                "source_ip_cidr": [f"{vpn_ip}/32"],
                "action": "reject",
                "method": "default",
            }
            if dom.startswith("."):
                host = dom.lstrip(".")
                rule["domain"] = [host, f"www.{host}"]
                rule["domain_suffix"] = [f".{host}"]
            else:
                rule["domain"] = [dom]
            rules.append(rule)
    return rules


def normalize_disabled(items: list[Any]) -> list[str]:
    import re

    ip_re = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in items or []:
        if isinstance(raw, dict):
            vpn_ip = str(raw.get("vpn_ip", "")).strip()
        else:
            vpn_ip = str(raw).strip()
        if not vpn_ip or not ip_re.match(vpn_ip) or vpn_ip in seen:
            continue
        seen.add(vpn_ip)
        cleaned.append(vpn_ip)
    cleaned.sort()
    return cleaned


def build_disabled_client_rules(disabled: list[str]) -> list[dict[str, Any]]:
    rules: list[dict[str, Any]] = []
    for vpn_ip in normalize_disabled(disabled):
        rules.append(
            {
                "_admin": True,
                "_admin_disabled": True,
                "source_ip_cidr": [f"{vpn_ip}/32"],
                "action": "reject",
                "method": "default",
            }
        )
    return rules


def disabled_policy_lines(disabled: list[str]) -> list[str]:
    lines: list[str] = []
    for vpn_ip in normalize_disabled(disabled):
        lines.append(
            f"iptables -A TO_CLIENT_DISABLED -i awg0 -s {vpn_ip}/32 -j DROP"
        )
    return lines


def normalize_rate_limits(items: list[Any]) -> list[dict[str, Any]]:
    import re

    ip_re = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        if not vpn_ip or not ip_re.match(vpn_ip) or vpn_ip in seen:
            continue
        row: dict[str, Any] = {"vpn_ip": vpn_ip}
        for key in ("download_mbit", "upload_mbit"):
            raw = item.get(key)
            if raw is None or raw == "":
                continue
            try:
                value = float(raw)
            except (TypeError, ValueError):
                continue
            if value <= 0 or value > 10_000:
                continue
            mbit = int(value) if value == int(value) else round(value, 1)
            row[key] = mbit
        try:
            fwmark = int(item.get("fwmark") or 0)
        except (TypeError, ValueError):
            fwmark = 0
        if fwmark > 0:
            row["fwmark"] = fwmark
        match_ip = str(item.get("match_ip") or "").strip()
        if match_ip and ip_re.match(match_ip):
            row["match_ip"] = match_ip
        if "download_mbit" in row or "upload_mbit" in row:
            cleaned.append(row)
            seen.add(vpn_ip)
    cleaned.sort(key=lambda row: row["vpn_ip"])
    return cleaned


def rate_limits_by_vpn(limits: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {row["vpn_ip"]: row for row in normalize_rate_limits(limits)}


def build_traffic_rates_script(
    limits: list[dict[str, Any]],
    *,
    iface: str = "awg0",
    ifb: str = "ifb0",
    mark_iface: str = "",
) -> str:
    """tc HTB на awg0 по VPN IP; опционально fwmark на egress (VLESS без netns)."""
    rows = normalize_rate_limits(limits)
    lines = [
        "#!/bin/sh",
        "# auto-generated from TunnelOps (per-client rate limits)",
        "set -e",
        f'IFACE="{iface}"',
        f'IFB="{ifb}"',
        f'MARK_IFACE="{mark_iface}"',
        'tc qdisc del dev "$IFACE" root 2>/dev/null || true',
        'tc qdisc del dev "$IFACE" ingress 2>/dev/null || true',
        'tc qdisc del dev "$IFB" root 2>/dev/null || true',
        'ip link del "$IFB" 2>/dev/null || true',
        'if [ -n "$MARK_IFACE" ] && [ "$MARK_IFACE" != "$IFACE" ]; then',
        '  tc qdisc del dev "$MARK_IFACE" root 2>/dev/null || true',
        'fi',
    ]
    if not rows:
        lines.append('echo "traffic-rates: no limits, shaping cleared"')
        return "\n".join(lines) + "\n"

    has_download = any("download_mbit" in row for row in rows)
    has_upload = any("upload_mbit" in row for row in rows)
    has_mark = any(int(row.get("fwmark") or 0) > 0 or row.get("match_ip") for row in rows)
    lines.extend(
        [
            'ip link add "$IFB" type ifb 2>/dev/null || true',
            'ip link set "$IFB" up 2>/dev/null || true',
            'tc qdisc add dev "$IFACE" root handle 1: htb default 999',
            'tc class add dev "$IFACE" parent 1: classid 1:1 htb rate 10gbit ceil 10gbit',
            'tc class add dev "$IFACE" parent 1:1 classid 1:999 htb rate 10gbit ceil 10gbit',
        ]
    )
    if has_upload:
        lines.extend(
            [
                'tc qdisc add dev "$IFACE" handle ffff: ingress',
                'tc filter add dev "$IFACE" parent ffff: protocol ip u32 match u32 0 0 action mirred egress redirect dev "$IFB"',
                'tc qdisc add dev "$IFB" root handle 2: htb default 998',
                'tc class add dev "$IFB" parent 2: classid 2:1 htb rate 10gbit ceil 10gbit',
                'tc class add dev "$IFB" parent 2:1 classid 2:998 htb rate 10gbit ceil 10gbit',
            ]
        )
    if has_mark:
        lines.extend(
            [
                'if [ -n "$MARK_IFACE" ]; then',
                '  if [ "$MARK_IFACE" = "$IFACE" ]; then',
                '    MARK_ROOT=1',
                '  else',
                '    tc qdisc add dev "$MARK_IFACE" root handle 3: htb default 999',
                '    tc class add dev "$MARK_IFACE" parent 3: classid 3:1 htb rate 10gbit ceil 10gbit',
                '    tc class add dev "$MARK_IFACE" parent 3:1 classid 3:999 htb rate 10gbit ceil 10gbit',
                '    MARK_ROOT=3',
                '  fi',
                'fi',
            ]
        )

    for idx, row in enumerate(rows, start=10):
        vpn_ip = row["vpn_ip"]
        match_ip = str(row.get("match_ip") or vpn_ip).strip() or vpn_ip
        fwmark = int(row.get("fwmark") or 0)
        on_mark_iface = bool(row.get("match_ip")) or fwmark > 0
        if "download_mbit" in row:
            rate = f"{row['download_mbit']}mbit"
            if on_mark_iface:
                lines.append('if [ -n "$MARK_IFACE" ]; then')
                lines.append(
                    f'  tc class add dev "$MARK_IFACE" parent ${{MARK_ROOT}}:1 classid ${{MARK_ROOT}}:{idx} '
                    f"htb rate {rate} ceil {rate}"
                )
                if fwmark > 0:
                    lines.append(
                        f'  tc filter add dev "$MARK_IFACE" parent ${{MARK_ROOT}}: protocol ip prio 1 '
                        f"handle {fwmark} fw flowid ${{MARK_ROOT}}:{idx}"
                    )
                else:
                    lines.append(
                        f'  tc filter add dev "$MARK_IFACE" parent ${{MARK_ROOT}}: protocol ip prio 1 u32 '
                        f"match ip dst {match_ip}/32 flowid ${{MARK_ROOT}}:{idx}"
                    )
                lines.append("fi")
            else:
                lines.append(f'tc class add dev "$IFACE" parent 1:1 classid 1:{idx} htb rate {rate} ceil {rate}')
                lines.append(
                    f'tc filter add dev "$IFACE" parent 1: protocol ip prio 1 u32 '
                    f'match ip dst {vpn_ip}/32 flowid 1:{idx}'
                )
        if "upload_mbit" in row:
            rate = f"{row['upload_mbit']}mbit"
            if on_mark_iface and match_ip:
                # Upload from VLESS client: public src IP on egress path (mirrored via IFB on MARK_IFACE).
                lines.append('if [ -n "$MARK_IFACE" ]; then')
                lines.append(
                    '  tc qdisc add dev "$MARK_IFACE" handle fffe: ingress 2>/dev/null || true'
                )
                lines.append(
                    '  tc filter add dev "$MARK_IFACE" parent fffe: protocol ip u32 match u32 0 0 '
                    'action mirred egress redirect dev "$IFB" 2>/dev/null || true'
                )
                lines.append(f'tc class add dev "$IFB" parent 2:1 classid 2:{idx} htb rate {rate} ceil {rate}')
                lines.append(
                    f'tc filter add dev "$IFB" parent 2: protocol ip prio 1 u32 '
                    f'match ip src {match_ip}/32 flowid 2:{idx}'
                )
                lines.append("fi")
            else:
                lines.append(f'tc class add dev "$IFB" parent 2:1 classid 2:{idx} htb rate {rate} ceil {rate}')
                lines.append(
                    f'tc filter add dev "$IFB" parent 2: protocol ip prio 1 u32 '
                    f'match ip src {vpn_ip}/32 flowid 2:{idx}'
                )

    lines.append(f'echo "traffic-rates: applied {len(rows)} client(s) on $IFACE"')
    return "\n".join(lines) + "\n"


def ndpi_policy_lines(blocks: list[dict[str, Any]]) -> list[str]:
    lines: list[str] = []
    for row in normalize_blocks(blocks):
        vpn_ip = row["vpn_ip"]
        for proto in row.get("protocols", []):
            if not np.is_valid_protocol(proto):
                continue
            lines.append(
                f"iptables -A TO_NDPI_BLOCK -i awg0 -s {vpn_ip}/32 -m ndpi --{proto} -j DROP"
            )
    return lines