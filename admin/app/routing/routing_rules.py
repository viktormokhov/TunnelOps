"""Сборка/чистка admin-правил sing-box и sync outbounds."""

import json
import re
from pathlib import Path
from typing import Any

from app.config.settings import settings

from app.routing.routing_config import (
    builtin_exits,
    default_exit_outbound,
    fail_closed_enabled,
    merged_exits,
    outbound_for_route,
    pick_exit_id,
    route_choices,
    tunnel_outbounds,
    unhealthy_rule_action,
)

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
    """Matchers geo/catalog для client_exit (подмена default-туннеля).

    Явные domain_routes / ip_cidr_routes сюда не входят — иначе client exit
    (клиент→свой exit) перебивает глобальный domain/ip route.
    """
    _ = routing  # default exit / choices снаружи; matchers — из живого cfg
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

    return templates


_VLESS_AUTH_USER_RE = re.compile(r"^c_[0-9a-f]{12}$")


def is_regeneratable_admin_rule(rule: dict[str, Any]) -> bool:
    """Rules written by admin apply_changes (persisted without _admin after sanitize)."""
    if (
        rule.get("_admin")
        or rule.get("_admin_client_exit")
        or rule.get("_admin_client_route")
        or rule.get("_admin_vless")
        or rule.get("_admin_dpi")
        or rule.get("_admin_lan_bypass")
    ):
        return True
    # DPI bypass: after sanitize `_admin*` gone; detect by fragment route-options.
    if rule.get("action") == "route-options" and (
        rule.get("tls_record_fragment") or rule.get("tls_fragment")
    ):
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


def is_global_domain_route_rule(rule: dict[str, Any]) -> bool:
    """Глобальное domain→outbound правило (без source); переписывается из routing.json."""
    if rule.get("action") != "route":
        return False
    if rule.get("source_ip_cidr") or rule.get("ip_cidr") or rule.get("rule_set"):
        return False
    if rule.get("network") or rule.get("protocol") or rule.get("port_range"):
        return False
    return _domain_matchers_present(rule)


def strip_managed_domain_route_rules(
    cfg: dict[str, Any], routing: dict[str, Any]
) -> dict[str, Any]:
    """Снять все глобальные domain-route правила; apply заново соберёт из domain_routes.

    Раньше при пустом domain_routes хвосты в config.json не чистились — client exit
    копировал их на клиентов (персональный domain route).
    """
    _ = routing  # контракт apply_changes; сносим все global domain routes, список не нужен
    rules = cfg.get("route", {}).get("rules", [])
    cfg.setdefault("route", {})["rules"] = [
        rule for rule in rules if not is_global_domain_route_rule(rule)
    ]
    return cfg

def build_lan_bypass_rules(access_policy: dict[str, Any] | None) -> list[dict[str, Any]]:
    """До all_traffic→exit: LAN CIDR уходит в direct (локальный маршрут к gateway-пиру)."""
    rules: list[dict[str, Any]] = []
    raw = access_policy if isinstance(access_policy, dict) else {}
    lans = raw.get("lans")
    if not isinstance(lans, list):
        cidr = str(raw.get("lan_cidr") or "").strip()
        allow = list(raw.get("lan_allow") or [])
        lans = [{"cidr": cidr, "allow": allow}] if cidr and allow else []
    for lan in lans:
        if not isinstance(lan, dict):
            continue
        cidr = str(lan.get("cidr") or "").strip()
        if not cidr:
            continue
        for ip in lan.get("allow") or []:
            vpn_ip = str(ip or "").strip()
            if not vpn_ip:
                continue
            rules.append(
                {
                    "_admin": True,
                    "_admin_lan_bypass": True,
                    "source_ip_cidr": [f"{vpn_ip}/32"],
                    "ip_cidr": [cidr],
                    "action": "route",
                    "outbound": "direct",
                }
            )
    return rules


def failover_action(
    outbound: str,
    bad: set[str],
    routing: dict[str, Any],
) -> dict[str, Any]:
    """Route на outbound; если он мёртв — на живую ноду (default, затем остальные), иначе fail-closed."""
    if outbound not in bad:
        return {"action": "route", "outbound": outbound}
    exits = merged_exits(routing)
    default_id = str(routing.get("default_exit") or pick_exit_id(routing)).strip().lower()
    for exit_id in (default_id, *exits):
        alt = str((exits.get(exit_id) or {}).get("outbound") or "")
        if alt.startswith("exit-") and alt not in bad:
            return {"action": "route", "outbound": alt}
    return unhealthy_rule_action(fail_closed=fail_closed_enabled(routing))


def build_client_exit_rules(
    client_exits: list[dict[str, Any]],
    routing: dict[str, Any],
    cfg: dict[str, Any],
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict[str, Any]]:
    """all_traffic → весь трафик клиента на exit; иначе только geo/tunnel matchers."""
    rules: list[dict[str, Any]] = []
    choices = route_choices(routing)
    bad = unhealthy_outbounds or set()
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
            else:
                rules.append({**base, **failover_action(outbound, bad, routing)})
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
            else:
                rules.append({**base, **failover_action(outbound, bad, routing)})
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
            rules.append({**base, **failover_action(outbound, bad, routing)})
        cidrs = [c for c in (item.get("cidrs") or []) if c]
        if cidrs:
            base = {"_admin": True, "_admin_client_route": True, **source, "ip_cidr": cidrs}
            rules.append({**base, **failover_action(outbound, bad, routing)})
    return rules


def build_admin_rules(
    routing: dict[str, Any],
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Domain routes before IP CIDR so SNI/host wins over broad CDN ranges.

    DPI route-options собирает apply_changes отдельно и ставит до client_exit /
    geo rule-set — иначе широкий geo/catalog matcher перехватывает трафик раньше.
    """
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
