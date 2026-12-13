#!/usr/bin/env python3
"""Apply VPN-oriented AdGuard Home settings (run on server against /opt/adguardhome/conf)."""

import os
import sys
from pathlib import Path

import yaml

CONF = Path("/opt/adguardhome/conf/AdGuardHome.yaml")


def main() -> None:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else CONF
    cfg = yaml.safe_load(path.read_text(encoding="utf-8"))
    adguard_real = os.environ.get("ADGUARD_REAL", "")
    vpn_subnet = os.environ.get("VPN_SUBNET", "")
    vpn_internal_subnet = os.environ.get("VPN_INTERNAL_SUBNET", "")
    admin_vip = os.environ.get("ADMIN_VIP", "")
    adguard_vip = os.environ.get("ADGUARD_VIP", "")
    upstream_dns = [x for x in os.environ.get("ADGUARD_UPSTREAM_DNS", "").split(",") if x]
    bootstrap_dns = [x for x in os.environ.get("ADGUARD_BOOTSTRAP_DNS", "").split(",") if x]
    fallback_dns = [x for x in os.environ.get("ADGUARD_FALLBACK_DNS", "").split(",") if x]

    cfg.setdefault("http", {})
    if adguard_real:
        cfg["http"]["address"] = f"{adguard_real}:3000"
    cfg["http"]["session_ttl"] = "720h"
    cfg["language"] = "ru"

    dns = cfg.setdefault("dns", {})
    if adguard_real:
        dns["bind_hosts"] = [adguard_real]
    dns["anonymize_client_ip"] = True
    if upstream_dns:
        dns["upstream_dns"] = upstream_dns
    else:
        dns.setdefault("upstream_dns", [])
    if bootstrap_dns:
        dns["bootstrap_dns"] = bootstrap_dns
    else:
        dns.setdefault("bootstrap_dns", [])
    if fallback_dns:
        dns["fallback_dns"] = fallback_dns
    else:
        dns.setdefault("fallback_dns", [])
    dns["upstream_mode"] = "parallel"
    allowed_clients = ["127.0.0.0/8"]
    if vpn_subnet:
        allowed_clients.insert(0, vpn_subnet)
    if vpn_internal_subnet:
        allowed_clients.insert(1 if vpn_subnet else 0, vpn_internal_subnet)
    dns["allowed_clients"] = allowed_clients
    dns["cache_size"] = 8388608
    dns["cache_optimistic"] = True
    dns["private_networks"] = [
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "::1/128",
        "fe80::/10",
        "fc00::/7",
    ]

    cfg.setdefault("querylog", {})["interval"] = "7d"
    cfg.setdefault("statistics", {})["interval"] = "24h"

    filters = cfg.setdefault("filters", [])
    by_id = {int(f.get("id", 0)): f for f in filters if isinstance(f, dict)}
    catalog = {
        1: ("AdGuard DNS filter", "https://adguardteam.github.io/HostlistsRegistry/assets/filter_1.txt"),
        2: ("AdAway Default Blocklist", "https://adguardteam.github.io/HostlistsRegistry/assets/filter_2.txt"),
        15: ("AdGuard Tracking Protection", "https://adguardteam.github.io/HostlistsRegistry/assets/filter_15.txt"),
    }
    for fid, (name, url) in catalog.items():
        if fid in by_id:
            by_id[fid]["enabled"] = True
        else:
            filters.append({"enabled": True, "url": url, "name": name, "id": fid})
    cfg["filters"] = filters
    cfg["user_rules"] = ["@@||localhost^", "@@||local^"]

    flt = cfg.setdefault("filtering", {})
    flt["safebrowsing_enabled"] = True
    flt["rewrites_enabled"] = True
    rewrites = []
    if adguard_vip:
        rewrites.append({"domain": "dns.vpn", "answer": adguard_vip})
    if admin_vip:
        rewrites.append({"domain": "admin.vpn", "answer": admin_vip})
    if rewrites:
        flt["rewrites"] = rewrites
    tz = __import__("os").environ.get("ROUTING_TIMEZONE", "UTC")
    flt.setdefault("blocked_services", {}).setdefault("schedule", {})["time_zone"] = tz

    cfg.setdefault("log", {}).update(
        {"max_backups": 3, "max_age": 7, "compress": True, "local_time": True}
    )

    path.write_text(yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False), encoding="utf-8")
    print(f"updated {path}")


if __name__ == "__main__":
    main()
