"""Normalize per-client domain/CIDR route overrides."""

import re
from pathlib import Path
from typing import Any

from app.routing import route_presets
from app.routing import routing_config as rc

IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
_HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")


def _norm_domain(raw: str) -> str | None:
    host = (raw or "").strip().lower().rstrip(".")
    if host.startswith("*."):
        host = host[2:]
    if host.startswith("www."):
        host = host[4:]
    if not host or not _HOST_RE.match(host) or "." not in host:
        return None
    return host


def _norm_domains(items: Any) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items or []:
        host = _norm_domain(str(item))
        if not host or host in seen:
            continue
        seen.add(host)
        out.append(host)
    return out


def _norm_cidrs(items: Any) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items or []:
        cidr = rc.normalize_cidr(str(item))
        if not cidr or cidr in seen:
            continue
        seen.add(cidr)
        out.append(cidr)
    return out


def normalize_client_routes(items: list[Any], admin_dir: Path) -> list[dict[str, Any]]:
    choices = rc.route_choices(rc.read_routing(admin_dir))
    cleaned: list[dict[str, Any]] = []

    def row_key(row: dict[str, Any]) -> tuple[str, str]:
        if row.get("preset"):
            return (row["vpn_ip"], f"preset:{row['preset']}")
        return (row["vpn_ip"], f"label:{row['label'].lower()}")

    for item in items or []:
        if not isinstance(item, dict):
            continue
        vpn_ip = str(item.get("vpn_ip", "")).strip()
        route = str(item.get("route", item.get("exit", ""))).strip().lower()
        if not vpn_ip or not IP_RE.match(vpn_ip) or route not in choices:
            continue

        preset = str(item.get("preset", "")).strip().lower()
        domains = _norm_domains(item.get("domains"))
        cidrs = _norm_cidrs(item.get("cidrs"))
        label = str(item.get("label", "")).strip()

        if preset:
            expanded = route_presets.expand_preset(preset)
            if not expanded:
                continue
            domains = _norm_domains(expanded["domains"]) or domains
            cidrs = _norm_cidrs(expanded.get("cidrs")) or cidrs
            label = label or expanded["label"]
        else:
            label = label or (domains[0] if domains else "")
            if not label:
                continue

        if not domains and not cidrs:
            continue

        row: dict[str, Any] = {
            "vpn_ip": vpn_ip,
            "route": route,
            "label": label,
            "domains": domains,
            "cidrs": cidrs,
        }
        if preset:
            row["preset"] = preset

        key = row_key(row)
        cleaned = [r for r in cleaned if row_key(r) != key]
        cleaned.append(row)

    cleaned.sort(key=lambda r: (r["vpn_ip"], r.get("preset") or "", r["label"].lower()))
    return cleaned


# alias used by tests / clients_config
_normalize_client_routes = normalize_client_routes


def read_client_routes(admin_dir: Path, raw: list[Any] | None = None) -> list[dict[str, Any]]:
    if raw is None:
        path = admin_dir / "clients.json"
        if not path.exists():
            return []
        import json

        data = json.loads(path.read_text(encoding="utf-8"))
        raw = data.get("client_routes", [])
    return normalize_client_routes(raw or [], admin_dir)


def routes_by_vpn(rows: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        out.setdefault(row["vpn_ip"], []).append(row)
    return out
