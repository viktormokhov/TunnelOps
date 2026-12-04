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
INTERFACE_RE = re.compile(r"^[a-z][a-z0-9_-]{1,40}$")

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
            interface = f"awg-exit-{exit_id}"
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
    for eid, spec in exits.items():
        c = colors.get(eid) or spec.get("color")
        if c: spec["color"] = c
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
        choices[exit_id] = {
            "id": exit_id,
            "label": spec["label"],
            "outbound": spec["outbound"],
        }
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
    normalized = read_routing_from_body(data)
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
    path = routing_file(admin_dir)
    path.write_text(
        json.dumps(normalized, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return normalized


def read_routing_from_body(body: dict[str, Any]) -> dict[str, Any]:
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
        custom.append(row)
    custom.sort(key=lambda row: row["id"])

    ip_cidr_routes = _clean_ip_cidr_routes(
        body.get("ip_cidr_routes", []),
        choices=choices,
    )

    colors = body.get("exit_colors") if isinstance(body.get("exit_colors"), dict) else {}
    for row in custom:
        if row.get("color"):
            colors[row["id"]] = row["color"]
    # Preserve prior value when UI omit the flag (color-only saves, etc.).
    if "fail_closed" in body:
        fail_closed = fail_closed_enabled(body)
    else:
        fail_closed = True
    return {
        "default_exit": str(default_exit or '').strip().lower(),
        "domain_routes": routes,
        "ip_cidr_routes": ip_cidr_routes,
        "custom_exits": custom,
        "exit_colors": {str(k): str(v) for k, v in colors.items() if k and v},
        "fail_closed": fail_closed,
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


MATCHER_KEYS = frozenset({
    "domain",
    "domain_suffix",
    "domain_keyword",
    "domain_regex",
    "ip_cidr",
    "rule_set",
    "port",
    "port_range",
})


def _rule_matchers(rule: dict[str, Any]) -> dict[str, Any]:
    return {k: rule[k] for k in MATCHER_KEYS if k in rule and rule[k]}


def _matcher_key(matchers: dict[str, Any]) -> str:
    return json.dumps(matchers, sort_keys=True, ensure_ascii=False)


def extract_tunnel_matchers(cfg: dict[str, Any], routing: dict[str, Any]) -> list[dict[str, Any]]:
    """Matchers for traffic that normally exits via tunnel (geo, domain, cidr, …)."""
    tunnel_tags = tunnel_outbounds(routing)
    seen: set[str] = set()
    templates: list[dict[str, Any]] = []

    for rule in cfg.get("route", {}).get("rules", []):
        if rule.get("_admin") or rule.get("action") != "route":
            continue
        if rule.get("outbound") not in tunnel_tags:
            continue
        matchers = _rule_matchers(rule)
        if not matchers:
            continue
        key = _matcher_key(matchers)
        if key in seen:
            continue
        seen.add(key)
        templates.append(matchers)

    for item in routing.get("domain_routes", []):
        domain = str(item.get("domain", "")).strip().lower().lstrip(".")
        if not domain:
            continue
        matchers = {
            "domain": [domain, f"www.{domain}"],
            "domain_suffix": [f".{domain}"],
        }
        key = _matcher_key(matchers)
        if key in seen:
            continue
        seen.add(key)
        templates.append(matchers)

    for item in routing.get("ip_cidr_routes", []):
        cidrs = item.get("cidrs") or []
        if not cidrs:
            continue
        matchers = {"ip_cidr": cidrs}
        key = _matcher_key(matchers)
        if key in seen:
            continue
        seen.add(key)
        templates.append(matchers)

    return templates


_VLESS_AUTH_USER_RE = re.compile(r"^c_[0-9a-f]{12}$")


def is_regeneratable_admin_rule(rule: dict[str, Any]) -> bool:
    """Rules written by admin apply_changes (persisted without _admin after sanitize)."""
    if rule.get("_admin") or rule.get("_admin_client_exit") or rule.get("_admin_client_route") or rule.get("_admin_vless"):
        return True
    # VLESS UUID→policy rules use auth_user=client id (no source_ip_cidr).
    auth_users = rule.get("auth_user") or []
    if auth_users and all(_VLESS_AUTH_USER_RE.match(str(u or "").strip()) for u in auth_users):
        return True
    cidrs = rule.get("source_ip_cidr") or []
    if not cidrs or not all("/32" in str(c) for c in cidrs):
        return False
    action = rule.get("action")
    outbound = str(rule.get("outbound", ""))
    has_traffic_matchers = bool(
        rule.get("network") or rule.get("protocol") or rule.get("port_range")
    )
    has_tunnel_matchers = bool(
        rule.get("domain")
        or rule.get("domain_suffix")
        or rule.get("rule_set")
        or rule.get("ip_cidr")
    )
    # Blanket per-client rule (all traffic → exit)
    if not has_tunnel_matchers and not has_traffic_matchers:
        if action == "route" and outbound.startswith("exit-"):
            return True
        if action == "reject":
            return True
    # Per-client tunnel overrides (source + geo/domain matchers)
    if has_tunnel_matchers and not has_traffic_matchers and action in ("route", "reject"):
        return True
    # Per-client traffic blocks (quic/ports) — must strip or apply_changes duplicates them
    if has_traffic_matchers and action == "reject":
        return True
    return False


def strip_regeneratable_rules(cfg: dict[str, Any]) -> dict[str, Any]:
    rules = cfg.get("route", {}).get("rules", [])
    cfg.setdefault("route", {})["rules"] = [
        rule for rule in rules if not is_regeneratable_admin_rule(rule)
    ]
    return cfg


def is_destination_ip_cidr_rule(rule: dict[str, Any]) -> bool:
    if rule.get("action") != "route":
        return False
    if not rule.get("ip_cidr"):
        return False
    if rule.get("source_ip_cidr"):
        return False
    if _domain_matchers_present(rule) or rule.get("rule_set"):
        return False
    return True


def _domain_matchers_present(rule: dict[str, Any]) -> bool:
    return bool(
        rule.get("domain")
        or rule.get("domain_suffix")
        or rule.get("domain_keyword")
        or rule.get("domain_regex")
    )


def strip_destination_ip_cidr_rules(cfg: dict[str, Any]) -> dict[str, Any]:
    """Remove static destination ip_cidr rules — they are managed via routing.json."""
    rules = cfg.get("route", {}).get("rules", [])
    cfg.setdefault("route", {})["rules"] = [
        rule for rule in rules if not is_destination_ip_cidr_rule(rule)
    ]
    return cfg


def strip_managed_domain_route_rules(
    cfg: dict[str, Any], routing: dict[str, Any]
) -> dict[str, Any]:
    """Remove previously applied domain_routes so apply_changes does not stack copies."""
    managed_hosts: set[str] = set()
    managed_suffixes: set[str] = set()
    for item in routing.get("domain_routes", []) or []:
        domain = str(item.get("domain", "")).strip().lower().lstrip(".")
        if not domain:
            continue
        managed_hosts.update({domain, f"www.{domain}"})
        managed_suffixes.add(f".{domain}")
    if not managed_hosts and not managed_suffixes:
        return cfg
    kept: list[dict[str, Any]] = []
    for rule in cfg.get("route", {}).get("rules", []):
        if rule.get("action") != "route":
            kept.append(rule)
            continue
        if rule.get("source_ip_cidr") or rule.get("ip_cidr") or rule.get("rule_set"):
            kept.append(rule)
            continue
        if rule.get("network") or rule.get("protocol") or rule.get("port_range"):
            kept.append(rule)
            continue
        domains = {str(d).strip().lower() for d in (rule.get("domain") or [])}
        suffixes = {str(s).strip().lower() for s in (rule.get("domain_suffix") or [])}
        if not domains and not suffixes:
            kept.append(rule)
            continue
        if domains <= managed_hosts and suffixes <= managed_suffixes:
            continue
        kept.append(rule)
    cfg.setdefault("route", {})["rules"] = kept
    return cfg

def build_client_exit_rules(
    client_exits: list[dict[str, Any]],
    routing: dict[str, Any],
    cfg: dict[str, Any],
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Override exit only for tunnel-bound traffic (geo/domain/…), not .ru/direct."""
    rules: list[dict[str, Any]] = []
    choices = route_choices(routing)
    bad = unhealthy_outbounds or set()
    fc = fail_closed_enabled(routing)
    default_outbound = outbound_for_route(routing.get("default_exit") or pick_exit_id(routing), routing)
    templates = extract_tunnel_matchers(cfg, routing)

    for item in client_exits or []:
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        route = str(item.get("exit", item.get("route", ""))).strip().lower()
        all_traffic = bool(item.get("all_traffic"))
        if not route and all_traffic:
            route = str(routing.get("default_exit") or pick_exit_id(routing)).strip().lower()
        if not vpn_ip or route not in choices:
            continue
        outbound = outbound_for_route(route, routing)
        if all_traffic:
            base = {"_admin": True, "_admin_client_exit": True, "_admin_client_full_exit": True, "source_ip_cidr": [f"{vpn_ip}/32"]}
            if route == "direct":
                rules.append({**base, "action": "route", "outbound": "direct"})
            elif outbound in bad:
                rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
            continue
        if route != "direct" and outbound == default_outbound:
            continue

        for matchers in templates:
            base: dict[str, Any] = {
                "_admin": True,
                "_admin_client_exit": True,
                "source_ip_cidr": [f"{vpn_ip}/32"],
                **matchers,
            }
            if route == "direct":
                rules.append({**base, "action": "route", "outbound": "direct"})
            elif outbound in bad:
                rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
    return rules


def _is_tunnel_route_rule(rule: dict[str, Any]) -> bool:
    if rule.get("network") or rule.get("protocol") or rule.get("port_range"):
        return False
    return bool(
        rule.get("domain")
        or rule.get("domain_suffix")
        or rule.get("domain_keyword")
        or rule.get("domain_regex")
        or rule.get("rule_set")
        or (rule.get("ip_cidr") and not rule.get("source_ip_cidr"))
    )


def restore_persisted_fail_closed(cfg: dict[str, Any], routing: dict[str, Any]) -> dict[str, Any]:
    """Undo fail-closed reject rules persisted in config.json from a prior apply."""
    exits = merged_exits(routing)
    default_outbound = default_exit_outbound(routing)
    for rule in cfg.get("route", {}).get("rules", []):
        if rule.get("_admin") or is_regeneratable_admin_rule(rule):
            continue
        if rule.get("action") != "reject" or rule.get("method") != "default":
            continue
        if not _is_tunnel_route_rule(rule):
            continue
        rule["action"] = "route"
        rule["outbound"] = default_outbound
        rule.pop("method", None)
    return cfg


def apply_fail_closed(
    cfg: dict[str, Any],
    unhealthy_outbounds: set[str],
    *,
    fail_closed: bool = True,
) -> dict[str, Any]:
    """Rewrite routes to dead exits: reject (kill-switch) or fall back to direct."""
    if not unhealthy_outbounds:
        return cfg
    rules = cfg.get("route", {}).get("rules", [])
    for rule in rules:
        if is_regeneratable_admin_rule(rule):
            continue
        outbound = rule.get("outbound")
        if rule.get("action") == "route" and outbound in unhealthy_outbounds:
            action = unhealthy_rule_action(fail_closed=fail_closed)
            rule["action"] = action["action"]
            if "outbound" in action:
                rule["outbound"] = action["outbound"]
            else:
                rule.pop("outbound", None)
            if "method" in action:
                rule["method"] = action["method"]
            else:
                rule.pop("method", None)
    return cfg




def build_client_route_rules(
    client_routes: list[dict],
    routing: dict,
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict]:
    """Per-vpn_ip domain/CIDR overrides; must precede global domain_routes."""
    rules: list[dict] = []
    bad = unhealthy_outbounds or set()
    fc = fail_closed_enabled(routing)
    choices = route_choices(routing)
    for item in client_routes or []:
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        route = str(item.get("route", "")).strip().lower()
        if not vpn_ip or route not in choices:
            continue
        outbound = outbound_for_route(route, routing)
        source = {"source_ip_cidr": [f"{vpn_ip}/32"]}
        for domain in item.get("domains") or []:
            domain = str(domain).strip().lower()
            if not domain:
                continue
            base = {
                "_admin": True,
                "_admin_client_route": True,
                **source,
                "domain": [domain, f"www.{domain}"],
                "domain_suffix": [f".{domain}"],
            }
            if outbound in bad:
                rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
        cidrs = [c for c in (item.get("cidrs") or []) if c]
        if cidrs:
            base = {"_admin": True, "_admin_client_route": True, **source, "ip_cidr": cidrs}
            if outbound in bad:
                rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
    return rules


def build_admin_rules(
    routing: dict[str, Any],
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Domain routes before IP CIDR so SNI/host wins over broad Google ranges."""
    rules: list[dict[str, Any]] = []
    bad = unhealthy_outbounds or set()
    fc = fail_closed_enabled(routing)
    for item in routing.get("domain_routes", []):
        domain = item["domain"]
        outbound = outbound_for_route(item["route"], routing)
        base = {
            "_admin": True,
            "domain": [domain, f"www.{domain}"],
            "domain_suffix": [f".{domain}"],
        }
        if outbound in bad:
            rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
        else:
            rules.append({**base, "action": "route", "outbound": outbound})
    for item in routing.get("ip_cidr_routes", []):
        cidrs = item.get("cidrs") or []
        if not cidrs:
            continue
        outbound = outbound_for_route(item["route"], routing)
        base: dict[str, Any] = {"_admin": True, "ip_cidr": cidrs}
        if outbound in bad:
            rules.append({**base, **unhealthy_rule_action(fail_closed=fc)})
        else:
            rules.append({**base, "action": "route", "outbound": outbound})
    return rules

def remap_orphan_exit_outbounds(cfg: dict[str, Any], routing: dict[str, Any]) -> dict[str, Any]:
    """Rewrite rules that still point at removed exit-* outbounds."""
    known = {o.get("tag") for o in cfg.get("outbounds") or [] if o.get("tag")}
    known |= {"direct", "block"}
    fallback = default_exit_outbound(routing)
    for rule in cfg.get("route", {}).get("rules", []):
        outbound = rule.get("outbound")
        if not outbound or not str(outbound).startswith("exit-"):
            continue
        if outbound in known:
            continue
        rule["outbound"] = fallback
    return cfg


def apply_tunnel_default(cfg: dict[str, Any], routing: dict[str, Any]) -> dict[str, Any]:
    default_outbound = default_exit_outbound(routing)
    tunnel_tags = tunnel_outbounds(routing)
    rules = cfg.get("route", {}).get("rules", [])
    for rule in rules:
        if rule.get("_admin"):
            continue
        outbound = rule.get("outbound")
        if outbound in tunnel_tags:
            rule["outbound"] = default_outbound
    return cfg


def _hydrate_vless_tunnel(admin_dir: Path | None, exit_id: str, tunnel: dict[str, Any] | None) -> dict[str, Any] | None:
    from app.exits import exit_vless as ev

    raw = tunnel if isinstance(tunnel, dict) else None
    if admin_dir is not None and exit_id:
        return ev.tunnel_from_secrets(admin_dir, exit_id, raw)
    return ev.normalize_vless_tunnel(raw)


def sync_outbounds(
    cfg: dict[str, Any],
    routing: dict[str, Any],
    *,
    admin_dir: Path | None = None,
) -> dict[str, Any]:
    """Ensure sing-box outbounds exist for all configured exit servers."""
    from app.exits import exit_vless as ev

    exits = merged_exits(routing)
    outbounds = cfg.setdefault("outbounds", [])
    by_tag = {o.get("tag"): o for o in outbounds if o.get("tag")}
    resolved_admin = admin_dir if admin_dir is not None else (Path(settings.sing_box_dir) / "admin")

    for spec in exits.values():
        if spec.get("builtin"):
            continue
        tag = spec["outbound"]
        proto = str(spec.get("protocol") or "awg").lower()
        if proto == "vless-reality":
            tunnel = _hydrate_vless_tunnel(
                resolved_admin, str(spec.get("id") or ""), spec.get("tunnel")
            )
            if not tunnel:
                continue
            desired = ev.build_enter_outbound(tag=tag, tunnel=tunnel)
            if tag in by_tag:
                idx = next(i for i, o in enumerate(outbounds) if o.get("tag") == tag)
                outbounds[idx] = desired
                by_tag[tag] = desired
            else:
                outbounds.append(desired)
                by_tag[tag] = desired
            continue

        iface = spec["interface"]
        if tag in by_tag:
            ob = by_tag[tag]
            if ob.get("type") == "direct":
                ob["bind_interface"] = iface
            elif ob.get("type") != "direct":
                # Protocol switched away from vless — restore bind_interface direct.
                desired = {"type": "direct", "tag": tag, "bind_interface": iface}
                idx = next(i for i, o in enumerate(outbounds) if o.get("tag") == tag)
                outbounds[idx] = desired
                by_tag[tag] = desired
        else:
            outbounds.append({
                "type": "direct",
                "tag": tag,
                "bind_interface": iface,
            })
            by_tag[tag] = outbounds[-1]

    builtin_tags = {spec["outbound"] for spec in builtin_exits().values()} | {"direct"}
    custom_tags = {spec["outbound"] for spec in exits.values() if not spec.get("builtin")}
    removable = [
        tag for tag in by_tag
        if tag.startswith("exit-") and tag not in builtin_tags and tag not in custom_tags
    ]
    if removable:
        cfg["outbounds"] = [o for o in outbounds if o.get("tag") not in removable]
    return cfg
