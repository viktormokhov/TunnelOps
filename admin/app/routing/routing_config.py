import ipaddress
import json
import re
from pathlib import Path
from typing import Any

from app.exits import exit_tunnel as et
from app.config.settings import settings


def builtin_exits() -> dict[str, dict[str, Any]]:
    return {}


ID_RE = re.compile(r"^[a-z][a-z0-9_-]{1,30}$")
OUTBOUND_RE = re.compile(r"^exit-[a-z0-9_-]{2,40}$")
# Linux iface ≤15 символов (IFNAMSIZ); старые awg-exit-* тоже проходят, если короткие.
INTERFACE_RE = re.compile(r"^[a-z][a-z0-9_-]{0,14}$")

DEFAULT_TELEGRAM_CIDRS = [
    "149.154.160.0/20",
    "91.108.4.0/22",
    "91.108.8.0/22",
    "91.108.12.0/22",
    "91.108.16.0/22",
    "91.108.20.0/22",
    "91.108.56.0/22",
    "91.108.50.0/24",
    "91.108.51.0/24",
    "95.161.64.0/20",
    "185.76.151.0/24",
]

DEFAULT_META_WHATSAPP_CIDRS = [
    "157.240.0.0/16",
    "31.13.24.0/21",
    "31.13.64.0/18",
    "31.13.96.0/19",
    "57.141.0.0/16",
    "57.144.0.0/14",
    # 57.154–57.159 (мобильные edge-ноды, иначе route.final → direct)
    "57.152.0.0/13",
    "129.134.0.0/16",
    "185.60.216.0/22",
    "66.220.144.0/20",
    "69.63.176.0/20",
    "69.171.224.0/19",
    "74.119.76.0/22",
    "103.4.96.0/22",
    "173.252.64.0/18",
    "45.64.40.0/22",
]

# e1–e16.whatsapp.net, c.whatsapp.net, CloudFront (моб. сеть) — иначе direct.
DEFAULT_WHATSAPP_EDGE_CIDRS = [
    "3.33.0.0/16",
    "13.33.0.0/16",
    "15.197.0.0/16",
]

DEFAULT_IP_CIDR_ROUTES: list[dict[str, Any]] = []

DEFAULT_ROUTING: dict[str, Any] = {
    "default_exit": "",
    "domain_routes": [],
    "ip_cidr_routes": [],
    "custom_exits": [],
    # Dead exit → reject (no leak to direct). Settings can turn this off.
    "fail_closed": True,
    # { mode: off|record, domains: ["example.com", ".cdn.example"], exit?: id }
    "dpi_bypass": {"mode": "off", "domains": []},
}


def routing_file(admin_dir: Path) -> Path:
    return admin_dir / "routing.json"


def normalize_cidr(raw: str) -> str | None:
    value = (raw or "").strip()
    if not value:
        return None
    try:
        return str(ipaddress.ip_network(value, strict=False))
    except ValueError:
        return None


def _normalize_ip_cidr_route(
    item: dict[str, Any],
    *,
    choices: dict[str, dict[str, str]],
) -> dict[str, Any] | None:
    name = str(item.get("name", "")).strip()
    route = str(item.get("route", "")).strip().lower()
    if not name or route not in choices:
        return None
    seen: set[str] = set()
    cidrs: list[str] = []
    for raw in item.get("cidrs") or []:
        normalized = normalize_cidr(str(raw))
        if normalized and normalized not in seen:
            seen.add(normalized)
            cidrs.append(normalized)
    if not cidrs:
        return None
    return {"name": name, "cidrs": cidrs, "route": route}


def _merge_missing_ip_cidr_routes(
    routes: list[dict[str, Any]],
    *,
    choices: dict[str, dict[str, str]],
) -> tuple[list[dict[str, Any]], bool]:
    """Add built-in CIDR groups that are missing on upgraded installs."""
    return routes, False
    # disabled geo-only:
    by_name = {str(r.get("name", "")).casefold(): r for r in routes}
    changed = False
    for template in DEFAULT_IP_CIDR_ROUTES:
        key = str(template.get("name", "")).casefold()
        route = str(template.get("route") or "").strip().lower()
        if route not in choices:
            continue
        normalized = _normalize_ip_cidr_route(template, choices=choices)
        if not normalized:
            continue
        if key not in by_name:
            routes.append(normalized)
            by_name[key] = normalized
            changed = True
            continue
        existing = by_name[key]
        seen = set(existing.get("cidrs") or [])
        added: list[str] = []
        for cidr in normalized.get("cidrs") or []:
            if cidr not in seen:
                seen.add(cidr)
                added.append(cidr)
        if added:
            existing["cidrs"] = sorted(seen)
            changed = True
    if changed:
        routes.sort(key=lambda row: str(row.get("name", "")).casefold())
    return routes, changed


def _clean_ip_cidr_routes(
    items: list[Any],
    *,
    choices: dict[str, dict[str, str]],
) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        normalized = _normalize_ip_cidr_route(item, choices=choices)
        if not normalized:
            continue
        key = normalized["name"].casefold()
        if key in seen_names:
            continue
        seen_names.add(key)
        cleaned.append(normalized)
    cleaned.sort(key=lambda row: row["name"].casefold())
    return cleaned


def _normalize_custom_exit(item: dict[str, Any]) -> dict[str, str] | None:
    from app.exits import exit_vless as ev

    exit_id = str(item.get("id", "")).strip().lower()
    label = str(item.get("label", "")).strip()
    outbound = str(item.get("outbound", "")).strip().lower()
    interface = str(item.get("interface", "")).strip().lower()
    if not exit_id or exit_id in builtin_exits() or exit_id in {"direct", "block"}:
        return None
    if not ID_RE.match(exit_id):
        return None
    if not label:
        label = exit_id
    if not outbound:
        outbound = f"exit-{exit_id}"
    if not OUTBOUND_RE.match(outbound):
        return None
    protocol = str(item.get("protocol") or "awg").strip().lower() or "awg"
    if protocol in ("amneziawg", "amnezia"):
        protocol = "awg"
    if protocol in ("wg",):
        protocol = "wireguard"
    transport = str(item.get("transport") or "").strip().lower()
    if transport not in ("tcp", "udp"):
        transport = "tcp" if protocol == "vless-reality" else "udp"
    if protocol == "vless-reality":
        if interface and not INTERFACE_RE.match(interface):
            return None
        interface = interface or ""
        tunnel = ev.normalize_vless_tunnel(item.get("tunnel")) if item.get("tunnel") else None
    else:
        if not interface:
            interface = et.awg_exit_iface(exit_id)
        if not INTERFACE_RE.match(interface):
            return None
        tunnel = et.normalize_tunnel(item.get("tunnel")) if item.get("tunnel") else None
    row: dict[str, Any] = {
        "id": exit_id,
        "label": label,
        "outbound": outbound,
        "interface": interface,
        "builtin": False,
        "protocol": protocol,
        "transport": transport,
    }
    if tunnel:
        row["tunnel"] = tunnel
    color = str(item.get("color") or "").strip()
    if color:
        row["color"] = color
    flag = str(item.get("flag") or "").strip().lower()
    if len(flag) == 2 and flag.isalpha():
        row["flag"] = flag
    return row


def merged_exits(routing: dict[str, Any]) -> dict[str, dict[str, Any]]:
    exits: dict[str, dict[str, Any]] = {
        k: dict(v) for k, v in builtin_exits().items()
    }
    for item in routing.get("custom_exits", []):
        if not isinstance(item, dict):
            continue
        normalized = _normalize_custom_exit(item)
        if normalized:
            exits[normalized["id"]] = normalized
    colors = routing.get("exit_colors") or {}
    flags = routing.get("exit_flags") or {}
    for eid, spec in exits.items():
        c = colors.get(eid) or spec.get("color")
        if c: spec["color"] = c
        f = flags.get(eid) or spec.get("flag")
        if f: spec["flag"] = f
        if not spec.get("protocol"):
            spec["protocol"] = "awg"
    return exits


def exits_list(routing: dict[str, Any]) -> list[dict[str, Any]]:
    return list(merged_exits(routing).values())

# helpers to insert after builtin_exits

def pick_exit_id(routing: dict[str, Any], *, prefer: str | None = None) -> str:
    exits = merged_exits(routing)
    if prefer:
        pref = str(prefer or '').strip().lower()
        if pref in exits:
            return pref
    current = str(str(routing.get("default_exit" or '').strip().lower() or ""))
    if current in exits:
        return current
    for exit_id in exits:
        return exit_id
    return "direct"


def default_exit_outbound(routing: dict[str, Any]) -> str:
    exits = merged_exits(routing)
    exit_id = pick_exit_id(routing)
    spec = exits.get(exit_id)
    if spec and spec.get("outbound"):
        return str(spec["outbound"])
    return "direct"



def route_choices(routing: dict[str, Any]) -> dict[str, dict[str, str]]:
    choices: dict[str, dict[str, str]] = {
        "direct": {"id": "direct", "label": "Direct", "outbound": "direct"},
    }
    for exit_id, spec in merged_exits(routing).items():
        row: dict[str, str] = {
            "id": exit_id,
            "label": spec["label"],
            "outbound": spec["outbound"],
        }
        color = str(spec.get("color") or "").strip()
        if color:
            row["color"] = color
        flag = str(spec.get("flag") or "").strip().lower()
        if len(flag) == 2 and flag.isalpha():
            row["flag"] = flag
        choices[exit_id] = row
    return choices


def tunnel_outbounds(routing: dict[str, Any]) -> set[str]:
    return {spec["outbound"] for spec in merged_exits(routing).values()}


def outbound_to_route(routing: dict[str, Any]) -> dict[str, str]:
    mapping = {"direct": "direct"}
    for exit_id, spec in merged_exits(routing).items():
        mapping[spec["outbound"]] = exit_id
    return mapping


def read_routing(admin_dir: Path) -> dict[str, Any]:
    path = routing_file(admin_dir)
    if not path.exists():
        return json.loads(json.dumps(DEFAULT_ROUTING))
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("default_exit"):
        data["default_exit"] = str(data.get("default_exit") or "").strip().lower()
    exits = merged_exits(data)
    if data.get("default_exit") not in exits:
        data["default_exit"] = pick_exit_id(data)
    cleaned_routes: list[dict[str, str]] = []
    choices = route_choices(data)
    for item in data.get("domain_routes", []):
        domain = str(item.get("domain", "")).strip().lower().lstrip(".")
        route = str(item.get("route", "")).strip().lower()
        if domain and route in choices:
            cleaned_routes.append({"domain": domain, "route": route})
    data["domain_routes"] = cleaned_routes
    choices = route_choices(data)
    if "ip_cidr_routes" not in data:
        data["ip_cidr_routes"] = _clean_ip_cidr_routes(
            DEFAULT_IP_CIDR_ROUTES,
            choices=choices,
        )
        routing_file(admin_dir).write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
    else:
        cleaned = _clean_ip_cidr_routes(
            data.get("ip_cidr_routes", []),
            choices=choices,
        )
        merged, changed = _merge_missing_ip_cidr_routes(cleaned, choices=choices)
        data["ip_cidr_routes"] = merged
        if changed:
            routing_file(admin_dir).write_text(
                json.dumps(data, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
    custom: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in data.get("custom_exits", []):
        normalized = _normalize_custom_exit(item) if isinstance(item, dict) else None
        if not normalized or normalized["id"] in seen:
            continue
        seen.add(normalized["id"])
        row = {
            k: normalized[k]
            for k in ("id", "label", "outbound", "interface", "protocol", "transport")
            if k in normalized and normalized[k] is not None
        }
        if normalized.get("tunnel"):
            row["tunnel"] = normalized["tunnel"]
        if normalized.get("color"):
            row["color"] = normalized["color"]
        custom.append(row)
    custom.sort(key=lambda row: row["id"])
    data["custom_exits"] = custom
    data["fail_closed"] = fail_closed_enabled(data)
    from app.routing.dpi_bypass import normalize_dpi_bypass

    data["dpi_bypass"] = normalize_dpi_bypass(data.get("dpi_bypass"))
    return data


def fail_closed_enabled(routing: dict[str, Any] | None) -> bool:
    """Kill-switch: unhealthy exit routes reject instead of falling through to direct."""
    if not routing:
        return True
    return routing.get("fail_closed", True) is not False


def unhealthy_rule_action(*, fail_closed: bool) -> dict[str, Any]:
    """Action when a rule's exit outbound is unhealthy."""
    if fail_closed:
        return {"action": "reject", "method": "default"}
    return {"action": "route", "outbound": "direct"}


def write_routing(admin_dir: Path, data: dict[str, Any]) -> dict[str, Any]:
    from app.exits import exit_secrets as es
    import os

    admin_dir.mkdir(parents=True, exist_ok=True)
    path = routing_file(admin_dir)
    prior: dict[str, Any] = {}
    if path.exists():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                prior = loaded
        except (OSError, json.JSONDecodeError):
            prior = {}
    body_had_flags = isinstance(data.get("exit_flags"), dict)
    normalized = read_routing_from_body(data, prior=prior)
    # private_key lives in secrets/exits — never persist in routing.json
    cleaned_exits: list[dict[str, Any]] = []
    for row in normalized.get("custom_exits") or []:
        item = dict(row)
        tun = item.get("tunnel")
        if isinstance(tun, dict):
            public = es.stash_tunnel_private_key(admin_dir, str(item.get("id") or ""), tun)
            if public:
                item["tunnel"] = public
            elif "tunnel" in item:
                del item["tunnel"]
        cleaned_exits.append(item)
    normalized["custom_exits"] = cleaned_exits
    flags = dict(normalized.get("exit_flags") or {})
    for row in cleaned_exits:
        eid = str(row.get("id") or "").strip().lower()
        if not eid:
            continue
        f = str(flags.get(eid) or row.get("flag") or "").strip().lower()
        if (not body_had_flags or not flags) and (len(f) != 2 or not f.isalpha()):
            sec = es.load_secrets(admin_dir, eid) or {}
            f = str(sec.get("flag") or "").strip().lower()
        if len(f) == 2 and f.isalpha():
            flags[eid] = f
            row["flag"] = f
            es.merge_secrets(admin_dir, eid, {"flag": f})
        elif body_had_flags and eid not in flags:
            row.pop("flag", None)
    normalized["exit_flags"] = flags
    path.write_text(
        json.dumps(normalized, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return normalized


def read_routing_from_body(
    body: dict[str, Any],
    *,
    prior: dict[str, Any] | None = None,
) -> dict[str, Any]:
    current_exits = merged_exits(body)
    default_exit = str(body.get("default_exit") or "").strip().lower()
    if default_exit not in current_exits:
        default_exit = pick_exit_id(body)

    routes: list[dict[str, str]] = []
    seen_domains: set[str] = set()
    choices = route_choices(body)
    for item in body.get("domain_routes", []):
        domain = str(item.get("domain", "")).strip().lower().lstrip(".")
        route = str(item.get("route", "")).strip().lower()
        if not domain or route not in choices or domain in seen_domains:
            continue
        seen_domains.add(domain)
        routes.append({"domain": domain, "route": route})

    custom: list[dict[str, str]] = []
    seen_exits: set[str] = set()
    for item in body.get("custom_exits", []):
        if not isinstance(item, dict):
            continue
        normalized = _normalize_custom_exit(item)
        if not normalized or normalized["id"] in seen_exits:
            continue
        seen_exits.add(normalized["id"])
        row = {
            "id": normalized["id"],
            "label": normalized["label"],
            "outbound": normalized["outbound"],
            "interface": normalized["interface"],
            "protocol": normalized.get("protocol") or "awg",
            "transport": normalized.get("transport")
            or ("tcp" if (normalized.get("protocol") or "") == "vless-reality" else "udp"),
        }
        if normalized.get("tunnel"):
            row["tunnel"] = normalized["tunnel"]
        if normalized.get("color"):
            row["color"] = normalized["color"]
        if normalized.get("flag"):
            row["flag"] = normalized["flag"]
        custom.append(row)
    custom.sort(key=lambda row: row["id"])

    ip_cidr_routes = _clean_ip_cidr_routes(
        body.get("ip_cidr_routes", []),
        choices=choices,
    )

    prior = prior if isinstance(prior, dict) else {}
    colors = body.get("exit_colors") if isinstance(body.get("exit_colors"), dict) else {}
    if not colors and isinstance(prior.get("exit_colors"), dict):
        colors = dict(prior["exit_colors"])
    if isinstance(body.get("exit_flags"), dict):
        flags = dict(body["exit_flags"])
    elif isinstance(prior.get("exit_flags"), dict):
        # UI/connection save без exit_flags — не затирать карту флагов.
        flags = dict(prior["exit_flags"])
    else:
        flags = {}
    for row in custom:
        if row.get("color"):
            colors[row["id"]] = row["color"]
        if row.get("flag"):
            flags[row["id"]] = row["flag"]
    if "fail_closed" in body:
        fail_closed = fail_closed_enabled(body)
    else:
        fail_closed = fail_closed_enabled(prior) if prior else True
    from app.routing.dpi_bypass import normalize_dpi_bypass

    dpi_bypass = normalize_dpi_bypass(body.get("dpi_bypass"))
    return {
        "default_exit": str(default_exit or '').strip().lower(),
        "domain_routes": routes,
        "ip_cidr_routes": ip_cidr_routes,
        "custom_exits": custom,
        "exit_colors": {str(k): str(v) for k, v in colors.items() if k and v},
        "exit_flags": {
            str(k): str(v).lower()
            for k, v in flags.items()
            if k and len(str(v).strip()) == 2 and str(v).isalpha()
        },
        "fail_closed": fail_closed,
        "dpi_bypass": dpi_bypass,
    }


def route_from_outbound(tag: str, routing: dict[str, Any] | None = None) -> str:
    if routing is not None:
        return outbound_to_route(routing).get(tag, tag)
    mapping = outbound_to_route({"custom_exits": []})
    return mapping.get(tag, tag)


def outbound_for_route(route_id: str, routing: dict[str, Any]) -> str:
    return route_choices(routing).get(route_id, {}).get("outbound", route_id)


def used_outbounds_for_routing(
    routing: dict[str, Any],
    client_exits: dict[str, str] | None = None,
) -> set[str]:
    """Exit outbounds referenced by the active routing policy (for health checks)."""
    exits = merged_exits(routing)
    used: set[str] = set()
    default_id = routing.get("default_exit") or pick_exit_id(routing)
    if default_id in exits:
        used.add(exits[default_id]["outbound"])
    for item in routing.get("ip_cidr_routes", []):
        used.add(outbound_for_route(str(item.get("route", "")), routing))
    for item in routing.get("domain_routes", []):
        used.add(outbound_for_route(str(item.get("route", "")), routing))
    if client_exits:
        if isinstance(client_exits, dict):
            route_ids = client_exits.values()
        else:
            route_ids = ((item.get("exit") or item.get("route") or "") for item in client_exits if isinstance(item, dict))
        for route_id in route_ids:
            used.add(outbound_for_route(str(route_id), routing))
    return {tag for tag in used if tag.startswith("exit-")}



from app.routing.routing_rules import (  # noqa: E402
    MATCHER_KEYS,
    apply_fail_closed,
    apply_tunnel_default,
    build_admin_rules,
    build_client_exit_rules,
    build_client_route_rules,
    build_lan_bypass_rules,
    extract_tunnel_matchers,
    failover_action,
    is_destination_ip_cidr_rule,
    is_regeneratable_admin_rule,
    remap_orphan_exit_outbounds,
    restore_persisted_fail_closed,
    strip_destination_ip_cidr_rules,
    strip_managed_domain_route_rules,
    strip_regeneratable_rules,
    sync_outbounds,
)
