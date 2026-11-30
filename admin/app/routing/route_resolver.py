"""Simulate sing-box route selection for a domain + optional client VPN IP."""
import ipaddress
import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.i18n import t
from app.routing import routing_config as rc

MATCHER_KEYS = frozenset({
    "domain",
    "domain_suffix",
    "domain_keyword",
    "domain_regex",
    "rule_set",
    "ip_cidr",
})


def normalize_host(domain: str) -> str:
    raw = (domain or "").strip().lower()
    if "://" in raw:
        raw = raw.split("://", 1)[1]
    raw = raw.split("/", 1)[0]
    raw = raw.split(":", 1)[0]
    return raw.rstrip(".")


def _ip_in_cidr(ip: str, cidr: str) -> bool:
    try:
        return ipaddress.ip_address(ip) in ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False


def adguard_match(host: str, pattern: str) -> bool:
    p = (pattern or "").strip().lower()
    if not p or p.startswith("#"):
        return False
    anchor_start = p.startswith("||")
    if anchor_start:
        p = p[2:]
    anchor_end = p.endswith("^")
    if anchor_end:
        p = p[:-1]
    p = p.lstrip(".")
    if not p:
        return False
    if anchor_start:
        if anchor_end:
            return host == p
        return host == p or host.endswith(f".{p}")
    if anchor_end:
        return host == p
    return host == p or host.endswith(f".{p}") or p in host


@lru_cache(maxsize=4)
def _load_rule_set_patterns(cache_key: str, paths: tuple[str, ...]) -> tuple[str, ...]:
    patterns: list[str] = []
    for path_str in paths:
        path = Path(path_str)
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s and not s.startswith("#"):
                patterns.append(s.lower())
    return tuple(patterns)


def _rule_set_paths(tag: str, *, geo_file: Path) -> tuple[str, ...]:
    if tag == "geo-blocked":
        return (str(geo_file),)
    return ()


def _matches_rule_set(host: str, tag: str, *, geo_file: Path) -> bool:
    paths = _rule_set_paths(tag, geo_file=geo_file)
    if not paths:
        return False
    patterns = _load_rule_set_patterns(tag, paths)
    return any(adguard_match(host, pattern) for pattern in patterns)


def _domain_matchers_present(rule: dict[str, Any]) -> bool:
    return any(key in rule for key in ("domain", "domain_suffix", "domain_keyword", "domain_regex", "rule_set"))


def _match_domain(host: str, rule: dict[str, Any], *, geo_file: Path) -> bool:
    if "domain" in rule:
        domains = {str(d).strip().lower() for d in rule.get("domain") or []}
        if host in domains:
            return True
    if "domain_suffix" in rule:
        for suffix in rule.get("domain_suffix") or []:
            s = str(suffix).strip().lower()
            if not s:
                continue
            if not s.startswith("."):
                s = f".{s}"
            if host.endswith(s) or host == s.lstrip("."):
                return True
    if "domain_keyword" in rule:
        for keyword in rule.get("domain_keyword") or []:
            kw = str(keyword).strip().lower()
            if kw and kw in host:
                return True
    if "domain_regex" in rule:
        for pattern in rule.get("domain_regex") or []:
            try:
                if re.search(str(pattern), host, re.IGNORECASE):
                    return True
            except re.error:
                continue
    if "rule_set" in rule:
        raw = rule.get("rule_set")
        tags = raw if isinstance(raw, list) else [raw]
        for tag in tags:
            tag = str(tag or "").strip()
            if tag and _matches_rule_set(host, tag, geo_file=geo_file):
                return True
    return False


def _rule_matches(
    rule: dict[str, Any],
    host: str,
    vpn_ip: str | None,
    *,
    geo_file: Path,
) -> bool:
    if rule.get("action") == "sniff":
        return False

    cidrs = rule.get("source_ip_cidr") or []
    if cidrs:
        if not vpn_ip:
            return False
        if not any(_ip_in_cidr(vpn_ip, str(cidr)) for cidr in cidrs):
            return False

    has_domain = _domain_matchers_present(rule)
    has_ip_only = "ip_cidr" in rule and not has_domain and "rule_set" not in rule
    if has_ip_only:
        return False

    if rule.get("network") or rule.get("protocol") or rule.get("port_range"):
        if not has_domain:
            return False

    if has_domain:
        return _match_domain(host, rule, geo_file=geo_file)

    if cidrs and not has_domain:
        return True

    return False


def _describe_rule(rule: dict[str, Any]) -> str:
    if rule.get("rule_set"):
        return f"rule_set:{rule['rule_set']}"
    if rule.get("domain"):
        sample = rule["domain"][0] if rule["domain"] else ""
        extra = len(rule["domain"]) - 1
        return f"domain:{sample}" + (f" +{extra}" if extra > 0 else "")
    if rule.get("domain_suffix"):
        return f"suffix:{rule['domain_suffix'][0]}"
    if rule.get("domain_keyword"):
        return f"keyword:{rule['domain_keyword'][0]}"
    if rule.get("source_ip_cidr") and not _domain_matchers_present(rule):
        return "client policy"
    return "route rule"


def _route_label(route_id: str, routing: dict[str, Any]) -> str:
    choices = rc.route_choices(routing)
    return choices.get(route_id, {}).get("label", route_id)


def resolve_domain_route(
    *,
    domain: str,
    vpn_ip: str | None,
    config_path: Path,
    admin_dir: Path,
    geo_file: Path,
) -> dict[str, Any]:
    host = normalize_host(domain)
    if not host:
        raise ValueError(t("err.domain_required"))

    vpn_ip = (vpn_ip or "").strip() or None
    routing = rc.read_routing(admin_dir)
    cfg = json.loads(config_path.read_text(encoding="utf-8"))
    rules = cfg.get("route", {}).get("rules", [])
    final_outbound = str(cfg.get("route", {}).get("final", "direct"))

    for index, rule in enumerate(rules):
        if not _rule_matches(rule, host, vpn_ip, geo_file=geo_file):
            continue
        action = rule.get("action")
        reason = _describe_rule(rule)
        if action == "reject":
            return {
                "ok": True,
                "domain": host,
                "vpn_ip": vpn_ip,
                "action": "reject",
                "route": "reject",
                "route_label": t("route.rejected"),
                "outbound": None,
                "reason": reason,
                "rule_index": index,
            }
        if action != "route":
            continue
        outbound = str(rule.get("outbound") or final_outbound)
        route_id = rc.route_from_outbound(outbound, routing)
        return {
            "ok": True,
            "domain": host,
            "vpn_ip": vpn_ip,
            "action": "route",
            "route": route_id,
            "route_label": _route_label(route_id, routing),
            "outbound": outbound,
            "reason": reason,
            "rule_index": index,
        }

    route_id = rc.route_from_outbound(final_outbound, routing)
    return {
        "ok": True,
        "domain": host,
        "vpn_ip": vpn_ip,
        "action": "route",
        "route": route_id,
        "route_label": _route_label(route_id, routing),
        "outbound": final_outbound,
        "reason": "final",
        "rule_index": None,
    }
