"""sing-box config sanitization and docker helpers."""
import subprocess

from app.config.settings import settings
from app.routing import routing_config as rc

def _strip_admin_rules(cfg: dict) -> dict:
    return rc.strip_regeneratable_rules(cfg)


def _sanitize_singbox_rule(rule: dict) -> dict:
    return {key: value for key, value in rule.items() if not str(key).startswith("_")}


def _migrate_tun_inbound(inbound: dict) -> dict:
    """sing-box ≥1.10: inet4/6_address → address[]."""
    if inbound.get("type") != "tun":
        return inbound
    out = dict(inbound)
    migrated: list[str] = []
    for key in ("inet4_address", "inet6_address"):
        if key not in out:
            continue
        val = out.pop(key)
        if isinstance(val, str) and val.strip():
            migrated.append(val.strip())
        elif isinstance(val, list):
            migrated.extend(str(x).strip() for x in val if str(x).strip())
    if not migrated:
        return out
    existing = out.get("address") or []
    if isinstance(existing, str):
        existing = [existing] if existing.strip() else []
    merged = list(dict.fromkeys([*existing, *migrated]))
    out["address"] = merged
    return out


def ensure_dns(cfg: dict) -> dict:
    """DNS → AdGuard (иначе lookup через публичные резолверы / local-only)."""
    from app.config.settings import settings

    adguard = (settings.adguard_real or settings.adguard_vip or "").strip() or "172.30.0.53"
    dns = cfg.get("dns")
    if not isinstance(dns, dict):
        dns = {}
    servers = dns.get("servers")
    if not isinstance(servers, list) or not servers:
        dns["servers"] = [
            {"type": "udp", "tag": "dns-adguard", "server": adguard},
            {"type": "local", "tag": "dns-local"},
        ]
    else:
        # Держим AdGuard первым, если уже был dns-блок без него.
        tags = {str(s.get("tag") or "") for s in servers if isinstance(s, dict)}
        if "dns-adguard" not in tags:
            dns["servers"] = [
                {"type": "udp", "tag": "dns-adguard", "server": adguard},
                *servers,
            ]
    if not str(dns.get("final") or "").strip() or dns.get("final") in ("dns-remote", "dns-google"):
        dns["final"] = "dns-adguard"
    if not str(dns.get("strategy") or "").strip():
        dns["strategy"] = "ipv4_only"
    cfg["dns"] = dns
    route = cfg.setdefault("route", {})
    if not str(route.get("default_domain_resolver") or "").strip() or route.get(
        "default_domain_resolver"
    ) in ("dns-remote", "dns-google"):
        route["default_domain_resolver"] = "dns-adguard"
    return cfg


def _sanitize_singbox_config(cfg: dict) -> dict:
    cfg = ensure_dns(cfg)
    rules = cfg.get("route", {}).get("rules", [])
    cfg.setdefault("route", {})["rules"] = [_sanitize_singbox_rule(rule) for rule in rules]
    cfg["inbounds"] = [_migrate_tun_inbound(dict(row)) for row in (cfg.get("inbounds") or [])]
    return cfg


def _docker_running(name: str) -> bool:
    if not name:
        return False
    try:
        from app.infra import dockerutil

        r = dockerutil.run(
            ["docker", "inspect", "-f", "{{.State.Running}}", name],
            timeout=5,
        )
        return r.returncode == 0 and (r.stdout or "").strip().lower() == "true"
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return False


def host_netns_container() -> str:
    """Always-on netns owner. Amnezia/WG plugins share this namespace — never use them as core."""
    return getattr(settings, "vpn_core_container", None) or "vpn-core"

