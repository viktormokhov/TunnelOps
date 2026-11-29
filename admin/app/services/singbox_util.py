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
    legacy: list[str] = []
    for key in ("inet4_address", "inet6_address"):
        if key not in out:
            continue
        val = out.pop(key)
        if isinstance(val, str) and val.strip():
            legacy.append(val.strip())
        elif isinstance(val, list):
            legacy.extend(str(x).strip() for x in val if str(x).strip())
    if not legacy:
        return out
    existing = out.get("address") or []
    if isinstance(existing, str):
        existing = [existing] if existing.strip() else []
    merged = list(dict.fromkeys([*existing, *legacy]))
    out["address"] = merged
    return out


def _sanitize_singbox_config(cfg: dict) -> dict:
    rules = cfg.get("route", {}).get("rules", [])
    cfg.setdefault("route", {})["rules"] = [_sanitize_singbox_rule(rule) for rule in rules]
    cfg["inbounds"] = [_migrate_tun_inbound(dict(row)) for row in (cfg.get("inbounds") or [])]
    return cfg


def _docker_running(name: str) -> bool:
    if not name:
        return False
    try:
        r = subprocess.run(
            ["docker", "inspect", "-f", "{{.State.Running}}", name],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return r.returncode == 0 and (r.stdout or "").strip().lower() == "true"
    except (OSError, subprocess.TimeoutExpired):
        return False


def host_netns_container() -> str:
    """Always-on netns owner. Amnezia/WG plugins share this namespace — never use them as core."""
    return getattr(settings, "vpn_core_container", None) or "vpn-core"

