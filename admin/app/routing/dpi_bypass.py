"""Обход DPI (TLS fragment) по списку доменов от пользователя."""

from typing import Any

from app.routing.route_presets import expand_preset

DPI_MODES = frozenset({"off", "record", "fragment"})
_DOMAIN_RE_OK = "abcdefghijklmnopqrstuvwxyz0123456789.-"


def _norm_domain(raw: str) -> str | None:
    value = (raw or "").strip().lower().rstrip(".")
    if not value:
        return None
    # срезать схему/путь, если вставили URL
    if "://" in value:
        value = value.split("://", 1)[1]
    value = value.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
    if ":" in value and not value.startswith("["):
        # host:port → host
        host, _, port = value.rpartition(":")
        if port.isdigit():
            value = host
    if value.startswith("*."):
        value = "." + value[2:]
    if not value or value == ".":
        return None
    check = value[1:] if value.startswith(".") else value
    if not check or any(ch not in _DOMAIN_RE_OK for ch in check):
        return None
    if ".." in check or check.startswith("-") or check.endswith("-"):
        return None
    return value


def _uniq_domains(values: list[Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values or []:
        domain = _norm_domain(str(raw))
        if not domain or domain in seen:
            continue
        seen.add(domain)
        out.append(domain)
    return out


def normalize_dpi_bypass(raw: Any) -> dict[str, Any]:
    """Вернуть {mode, domains, exit}. Legacy {preset: mode} разворачивается в домены."""
    if not isinstance(raw, dict):
        return {"mode": "off", "domains": [], "exit": ""}

    mode = str(raw.get("mode") or "").strip().lower()
    if mode == "fragment":
        mode = "record"
    domains = _uniq_domains(list(raw.get("domains") or []))
    exit_id = str(raw.get("exit") or "").strip().lower()

    # legacy: {"<preset>": "record", ...}
    if not domains and "domains" not in raw and "mode" not in raw:
        legacy_mode = "off"
        for key, val in raw.items():
            site = str(key or "").strip().lower()
            m = str(val or "").strip().lower()
            if m not in DPI_MODES or m == "off":
                continue
            if m == "fragment":
                m = "record"
            meta = expand_preset(site)
            if not meta:
                # возможно уже домен в ключе
                domain = _norm_domain(site)
                if domain:
                    domains.append(domain)
                    legacy_mode = m
                continue
            for d in meta.get("domains") or []:
                domain = _norm_domain(str(d))
                if domain:
                    domains.append(domain)
            legacy_mode = m
        domains = _uniq_domains(domains)
        mode = legacy_mode

    if mode not in DPI_MODES:
        mode = "record" if domains else "off"
    if mode == "off" or not domains:
        return {"mode": "off", "domains": [], "exit": exit_id}
    return {"mode": mode, "domains": domains, "exit": exit_id}


def build_dpi_bypass_rules(routing: dict[str, Any]) -> list[dict[str, Any]]:
    """TLS fragment и при необходимости route на выбран exit."""
    from app.routing.routing_config import outbound_for_route, route_choices

    bypass = normalize_dpi_bypass(routing.get("dpi_bypass"))
    mode = str(bypass.get("mode") or "off")
    domains = list(bypass.get("domains") or [])
    if mode == "off" or not domains:
        return []

    exact: list[str] = []
    suffixes: list[str] = []
    for domain in domains:
        if domain.startswith("."):
            suffixes.append(domain)
            continue
        exact.extend([domain, f"www.{domain}"])
        suffixes.append(f".{domain}")
    exact = list(dict.fromkeys(exact))
    suffixes = list(dict.fromkeys(suffixes))

    opts: dict[str, Any] = {
        "_admin": True,
        "_admin_dpi": True,
        "action": "route-options",
    }
    if exact:
        opts["domain"] = exact
    if suffixes:
        opts["domain_suffix"] = suffixes
    if mode == "fragment":
        opts["tls_fragment"] = True
    else:
        opts["tls_record_fragment"] = True
    rules: list[dict[str, Any]] = [opts]

    exit_id = str(bypass.get("exit") or "").strip().lower()
    if not exit_id:
        exit_id = str(routing.get("default_exit") or "").strip().lower()
    choices = route_choices(routing)
    if exit_id and exit_id != "direct" and exit_id in choices:
        route_rule: dict[str, Any] = {
            "_admin": True,
            "_admin_dpi": True,
            "action": "route",
            "outbound": outbound_for_route(exit_id, routing),
        }
        if exact:
            route_rule["domain"] = exact
        if suffixes:
            route_rule["domain_suffix"] = suffixes
        rules.append(route_rule)
    return rules
