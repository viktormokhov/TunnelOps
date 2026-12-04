"""Клиентский VLESS + Reality на enter (UUID / URI / inbound users)."""

import json
import os
import re
import subprocess
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

from app.clients import qr_util
from app.clients import vless_reality_keys as vrs
from app.config import paths
from app.config.settings import settings
from app.exits import exit_vless as ev
from app.i18n import t
from app.protocols import protocols_config as pc

INBOUND_TAG = "vless-in"
NAME_RE = re.compile(r"^[\w.\- ]{1,64}$", re.UNICODE)
ID_RE = re.compile(r"^c_[0-9a-f]{12}$")
IP_RE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")


def clients_path(admin_dir: Path) -> Path:
    return admin_dir / paths.VLESS_CLIENTS_FILE


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _new_id() -> str:
    return f"c_{uuid.uuid4().hex[:12]}"


def _normalize_domain(raw: str) -> str | None:
    s = str(raw or "").strip().lower().lstrip(".")
    if not s or " " in s or "/" in s or ":" in s:
        return None
    if not re.match(r"^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$", s):
        return None
    return s


def _normalize_routes(raw: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not isinstance(raw, list):
        return out
    for item in raw:
        if not isinstance(item, dict):
            continue
        route = str(item.get("route") or item.get("exit") or "").strip().lower()
        if not route:
            continue
        domains: list[str] = []
        seen_d: set[str] = set()
        for d in item.get("domains") or []:
            dom = _normalize_domain(str(d))
            if not dom or dom in seen_d:
                continue
            seen_d.add(dom)
            domains.append(dom)
        cidrs: list[str] = []
        seen_c: set[str] = set()
        for c in item.get("cidrs") or []:
            cidr = str(c or "").strip()
            if not cidr or cidr in seen_c:
                continue
            seen_c.add(cidr)
            cidrs.append(cidr)
        if not domains and not cidrs:
            continue
        out.append({"route": route, "domains": domains, "cidrs": cidrs})
    return out


def _normalize_site_blocks(raw: Any) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    items = raw if isinstance(raw, list) else []
    for item in items:
        # accept ".example.com" (suffix) or "example.com"
        s = str(item or "").strip().lower()
        if not s:
            continue
        suffix = s.startswith(".")
        host = _normalize_domain(s)
        if not host:
            continue
        key = f".{host}" if suffix else host
        if key in seen:
            continue
        seen.add(key)
        out.append(key)
    return sorted(out)


def _normalize_blocks(raw: Any) -> list[str]:
    """nDPI protocol ids that have sing-box port/protocol matchers (not host xt_ndpi)."""
    from app.traffic import ndpi_protocols as np
    from app.traffic.traffic_policy import _NDPI_TO_CATEGORY

    valid = set(np.protocol_ids())
    out: list[str] = []
    seen: set[str] = set()
    for item in raw or []:
        key = str(item or "").strip().lower()
        if not key or key not in valid or key not in _NDPI_TO_CATEGORY or key in seen:
            continue
        seen.add(key)
        out.append(key)
    return sorted(out)


def _normalize_client(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    cid = str(raw.get("id") or "").strip()
    name = str(raw.get("name") or "").strip()
    uuid_s = str(raw.get("uuid") or "").strip()
    flow = str(raw.get("flow") or "").strip() or ev.DEFAULT_FLOW
    if not cid or not ID_RE.match(cid):
        return None
    if not name or not NAME_RE.match(name):
        return None
    if not uuid_s or not ev.UUID_RE.match(uuid_s):
        return None
    allow_share = bool(raw.get("allow_share"))
    try:
        max_sessions = int(raw.get("max_sessions", 1))
    except (TypeError, ValueError):
        max_sessions = 1
    if max_sessions < 0:
        max_sessions = 0
    if allow_share:
        max_sessions = 0
    elif max_sessions < 1:
        max_sessions = 1
    enabled = raw.get("enabled", True)
    if enabled is None:
        enabled = True
    exit_id = str(raw.get("exit") or raw.get("client_exit") or "").strip().lower()
    routes = _normalize_routes(raw.get("routes") or raw.get("client_routes"))
    site_blocks = _normalize_site_blocks(raw.get("site_blocks") or raw.get("blocked_sites"))
    blocks = _normalize_blocks(raw.get("blocks") or raw.get("blocked_protocols"))
    alias = str(raw.get("alias") or "").strip()
    if len(alias) > 64:
        alias = alias[:64]
    vpn_ip = str(raw.get("vpn_ip") or "").strip()
    if vpn_ip and not IP_RE.match(vpn_ip):
        vpn_ip = ""
    out: dict[str, Any] = {
        "id": cid,
        "name": name,
        "alias": alias,
        "uuid": uuid_s,
        "flow": flow,
        "allow_share": allow_share,
        "max_sessions": max_sessions,
        "enabled": bool(enabled),
        "vpn_ip": vpn_ip,
        "exit": exit_id,
        "all_traffic": bool(raw.get("all_traffic") or raw.get("client_exit_all_traffic")),
        "routes": routes,
        "site_blocks": site_blocks,
        "blocks": blocks,
        "created_at": str(raw.get("created_at") or _now()),
    }
    return out


def ensure_vpn_ips(admin_dir: Path) -> list[dict[str, Any]]:
    """Assign 10.8.1.x to VLESS clients that still lack vpn_ip."""
    from app.clients import clients_config as cc

    clients = read_clients(admin_dir)
    allocated = cc.collect_allocated_vpn_ips(admin_dir)
    for row in clients:
        vip = str(row.get("vpn_ip") or "").strip()
        if vip and IP_RE.match(vip):
            allocated.add(vip)
    changed = False
    for row in clients:
        vip = str(row.get("vpn_ip") or "").strip()
        if vip and IP_RE.match(vip):
            continue
        vip = cc.next_free_vpn_ip(allocated)
        row["vpn_ip"] = vip
        allocated.add(vip)
        changed = True
    if changed:
        write_clients(admin_dir, clients)
    return clients


def read_clients(admin_dir: Path) -> list[dict[str, Any]]:
    path = clients_path(admin_dir)
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    items = raw.get("clients") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for row in items:
        norm = _normalize_client(row if isinstance(row, dict) else None)
        if norm:
            out.append(norm)
    return out


def write_clients(admin_dir: Path, clients: list[dict[str, Any]]) -> list[dict[str, Any]]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    cleaned: list[dict[str, Any]] = []
    for row in clients:
        norm = _normalize_client(row)
        if norm:
            cleaned.append(norm)
    path = clients_path(admin_dir)
    path.write_text(
        json.dumps({"clients": cleaned}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return cleaned


def get_client(admin_dir: Path, client_id: str) -> dict[str, Any] | None:
    cid = (client_id or "").strip()
    for row in read_clients(admin_dir):
        if row["id"] == cid:
            return row
    return None


_LIVE_AT = 0.0
_LIVE_MAP: dict[str, dict[str, Any]] = {}
_LIVE_TTL_SEC = 5.0
LAST_SEEN_FILE = "vless_last_seen.json"


def _last_seen_path(admin_dir: Path) -> Path:
    return admin_dir / LAST_SEEN_FILE


def _load_last_seen(admin_dir: Path) -> dict[str, dict[str, Any]]:
    path = _last_seen_path(admin_dir)
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, Any]] = {}
    for key, val in raw.items():
        if not isinstance(val, dict):
            continue
        cid = str(key or "").strip()
        if not cid or not ID_RE.match(cid):
            continue
        try:
            ts = int(val.get("latest_handshake_unix") or 0)
        except (TypeError, ValueError):
            ts = 0
        rip = str(val.get("real_ip") or "").strip()
        if ts <= 0 and not rip:
            continue
        out[cid] = {"real_ip": rip, "latest_handshake_unix": ts if ts > 0 else None}
    return out


def _save_last_seen(admin_dir: Path, data: dict[str, dict[str, Any]]) -> None:
    path = _last_seen_path(admin_dir)
    try:
        admin_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError:
        pass


def _peer_ip_from_ss_endpoint(raw: str) -> str:
    """`[::ffff:1.2.3.4]:12345` / `1.2.3.4:12345` → `1.2.3.4`."""
    s = str(raw or "").strip()
    if not s:
        return ""
    if s.startswith("["):
        end = s.find("]")
        host = s[1:end] if end > 0 else s
    else:
        host = s.rsplit(":", 1)[0]
    if host.startswith("::ffff:"):
        host = host[7:]
    host = host.strip()
    if not host or host in ("*", "0.0.0.0", "::"):
        return ""
    # Ignore docker/bridge noise.
    if host.startswith(("172.17.", "172.18.", "172.30.", "10.8.1.", "127.")):
        return ""
    return host


def _vless_listen_port(admin_dir: Path) -> int:
    try:
        return int(pc.inbound(admin_dir, "vless_reality").get("listen_port") or 443)
    except (TypeError, ValueError):
        return 443


def _fetch_vless_peer_ips(admin_dir: Path) -> set[str]:
    """Public client IPs with ESTABLISHED TCP to Reality listen port (amnezia netns)."""
    port = _vless_listen_port(admin_dir)
    container = (settings.amnezia_container or "amnezia-awg2").strip()
    cmd = [
        "docker",
        "exec",
        container,
        "ss",
        "-H",
        "-tn",
        "state",
        "established",
        f"( sport = :{port} )",
    ]
    try:
        from app import dockerutil

        r = dockerutil.run(cmd, timeout=8)
    except (OSError, subprocess.TimeoutExpired, RuntimeError):
        return set()
    if r.returncode != 0:
        return set()
    peers: set[str] = set()
    for line in (r.stdout or "").splitlines():
        parts = line.split()
        if len(parts) < 4:
            continue
        rip = _peer_ip_from_ss_endpoint(parts[3])
        if rip:
            peers.add(rip)
    return peers


def live_presence_map(admin_dir: Path) -> dict[str, dict[str, Any]]:
    """client_id → real_ip / handshake_age_sec from TCP peers on Reality port + sticky last-seen."""
    global _LIVE_AT, _LIVE_MAP
    now = time.time()
    if now - _LIVE_AT < _LIVE_TTL_SEC and _LIVE_MAP:
        return _LIVE_MAP

    stored = _load_last_seen(admin_dir)
    clients = [c for c in read_clients(admin_dir) if c.get("id")]
    # Disabled clients never count as online (TCP may linger until apply drops UUID).
    enabled_ids = [str(c["id"]) for c in clients if bool(c.get("enabled", True))]
    all_ids = [str(c["id"]) for c in clients]

    active: dict[str, dict[str, Any]] = {}

    peers = _fetch_vless_peer_ips(admin_dir)
    used_ips: set[str] = set()

    # Sticky revive: known client IP still connected.
    for cid in enabled_ids:
        if cid in active:
            continue
        prev_ip = str((stored.get(cid) or {}).get("real_ip") or "").strip()
        if prev_ip and prev_ip in peers and prev_ip not in used_ips:
            active[cid] = {
                "real_ip": prev_ip,
                "latest_handshake_unix": int(now),
                "handshake_age_sec": 0,
                "online": True,
            }
            used_ips.add(prev_ip)

    remaining = {ip for ip in peers if ip not in used_ips}
    unassigned = [cid for cid in enabled_ids if cid not in active]

    # Single leftover enabled client ↔ leftover peer(s).
    if unassigned and remaining:
        if len(unassigned) == 1:
            cid = unassigned[0]
            rip = sorted(remaining)[0]
            active[cid] = {
                "real_ip": rip,
                "latest_handshake_unix": int(now),
                "handshake_age_sec": 0,
                "online": True,
            }

    for cid, row in active.items():
        stored[cid] = {
            "real_ip": row.get("real_ip") or "",
            "latest_handshake_unix": row.get("latest_handshake_unix"),
        }
    if active:
        _save_last_seen(admin_dir, stored)

    result: dict[str, dict[str, Any]] = {}
    for cid in all_ids:
        if cid in active:
            result[cid] = active[cid]
            continue
        row = stored.get(cid) or {}
        ts = row.get("latest_handshake_unix")
        try:
            ts_i = int(ts) if ts else 0
        except (TypeError, ValueError):
            ts_i = 0
        age = max(0, int(now) - ts_i) if ts_i > 0 else None
        result[cid] = {
            "real_ip": str(row.get("real_ip") or ""),
            "latest_handshake_unix": ts_i if ts_i > 0 else None,
            "handshake_age_sec": age,
            "online": False,
        }
    _LIVE_MAP = result
    _LIVE_AT = now
    return result


def list_client_rows(admin_dir: Path) -> list[dict[str, Any]]:
    """Строки для merged clients UI."""
    from app.clients import clients_config as cc
    from app.traffic import traffic_policy as tp

    ensure_vpn_ips(admin_dir)
    live = live_presence_map(admin_dir)
    rate_map = tp.rate_limits_by_vpn(cc.read_rate_limits(admin_dir))
    rows: list[dict[str, Any]] = []
    for item in read_clients(admin_dir):
        enabled = bool(item.get("enabled", True))
        presence = live.get(item["id"]) or {}
        vpn_ip = str(item.get("vpn_ip") or "")
        rate = rate_map.get(vpn_ip) or {}
        # Disabled → no live handshake/real IP in UI (even if TCP not dropped yet).
        if enabled:
            real_ip = str(presence.get("real_ip") or "")
            hs_age = presence.get("handshake_age_sec")
            hs_unix = presence.get("latest_handshake_unix")
        else:
            real_ip = ""
            hs_age = None
            hs_unix = None
        rows.append(
            {
                "client_id": item["id"],
                "amnezia_name": item["name"],
                "vpn_ip": vpn_ip,
                "alias": str(item.get("alias") or ""),
                "display_name": str(item.get("alias") or "") or item["name"],
                "real_ip": real_ip,
                "blocked_protocols": list(item.get("blocks") or []),
                "blocked_sites": list(item.get("site_blocks") or []),
                "client_exit": str(item.get("exit") or ""),
                "client_exit_all_traffic": bool(item.get("all_traffic")),
                "client_routes": list(item.get("routes") or []),
                "rate_limit_download": rate.get("download_mbit"),
                "rate_limit_upload": rate.get("upload_mbit"),
                "enabled": enabled,
                "tunnel_type": "vless",
                "allow_share": bool(item.get("allow_share")),
                "max_sessions": int(item.get("max_sessions") or 0),
                "handshake_age_sec": hs_age,
                "latest_handshake_unix": hs_unix,
            }
        )
    return rows


def apply_policies_from_payload(admin_dir: Path, policies: list[Any]) -> list[dict[str, Any]]:
    """Update exit/routes/sites/enabled on VLESS clients. Amnezia storage untouched."""
    if not isinstance(policies, list) or not policies:
        return read_clients(admin_dir)
    by_id = {row["id"]: dict(row) for row in read_clients(admin_dir)}
    for raw in policies:
        if not isinstance(raw, dict):
            continue
        cid = str(raw.get("client_id") or raw.get("id") or "").strip()
        if not cid or cid not in by_id:
            continue
        row = by_id[cid]
        if "enabled" in raw:
            row["enabled"] = bool(raw.get("enabled"))
        if "exit" in raw or "client_exit" in raw:
            row["exit"] = str(raw.get("exit") or raw.get("client_exit") or "").strip().lower()
        if "all_traffic" in raw or "client_exit_all_traffic" in raw:
            row["all_traffic"] = bool(raw.get("all_traffic") or raw.get("client_exit_all_traffic"))
        if "routes" in raw or "client_routes" in raw:
            row["routes"] = _normalize_routes(raw.get("routes") or raw.get("client_routes"))
        if "site_blocks" in raw or "blocked_sites" in raw:
            row["site_blocks"] = _normalize_site_blocks(
                raw.get("site_blocks") or raw.get("blocked_sites")
            )
        if "blocks" in raw or "blocked_protocols" in raw:
            row["blocks"] = _normalize_blocks(raw.get("blocks") or raw.get("blocked_protocols"))
        if "alias" in raw:
            alias = str(raw.get("alias") or "").strip()
            row["alias"] = alias[:64]
        by_id[cid] = row
    return write_clients(admin_dir, list(by_id.values()))


def build_policy_rules(
    clients: list[dict[str, Any]],
    routing: dict[str, Any],
    cfg: dict[str, Any],
    *,
    unhealthy_outbounds: set[str] | None = None,
) -> list[dict[str, Any]]:
    """sing-box route rules keyed by auth_user (= VLESS user name = client id)."""
    from app.routing import routing_config as rc

    rules: list[dict[str, Any]] = []
    bad = unhealthy_outbounds or set()
    fc = rc.fail_closed_enabled(routing)
    choices = rc.route_choices(routing)
    default_outbound = rc.outbound_for_route(
        routing.get("default_exit") or rc.pick_exit_id(routing), routing
    )
    templates = rc.extract_tunnel_matchers(cfg, routing)

    for row in clients or []:
        cid = str(row.get("id") or "").strip()
        if not cid or not ID_RE.match(cid):
            continue
        auth = {"auth_user": [cid]}

        if not bool(row.get("enabled", True)):
            rules.append(
                {
                    "_admin": True,
                    "_admin_vless": True,
                    "_admin_disabled": True,
                    **auth,
                    "action": "reject",
                    "method": "default",
                }
            )
            continue

        # Protocol blocks ≈ Amnezia nDPI chips, but sing-box port/proto only (no xt_ndpi).
        from app.traffic.traffic_policy import (
            BLOCK_CATEGORIES,
            _NDPI_TO_CATEGORY,
            _normalize_port_range,
        )

        applied_cats: set[str] = set()
        for proto in row.get("blocks") or []:
            cat = _NDPI_TO_CATEGORY.get(str(proto))
            if not cat or cat in applied_cats:
                continue
            applied_cats.add(cat)
            spec = BLOCK_CATEGORIES.get(cat) or {}
            for matcher in spec.get("rules", []):
                rule = {
                    "_admin": True,
                    "_admin_vless": True,
                    "_admin_traffic": True,
                    **auth,
                    "action": "reject",
                    "method": "default",
                    **matcher,
                }
                if rule.get("port_range"):
                    rule["port_range"] = _normalize_port_range(rule["port_range"])
                rules.append(rule)

        for dom in row.get("site_blocks") or []:
            rule: dict[str, Any] = {
                "_admin": True,
                "_admin_vless": True,
                "_admin_site_block": True,
                **auth,
                "action": "reject",
                "method": "default",
            }
            s = str(dom)
            if s.startswith("."):
                host = s.lstrip(".")
                rule["domain"] = [host, f"www.{host}"]
                rule["domain_suffix"] = [f".{host}"]
            else:
                rule["domain"] = [s]
            rules.append(rule)

        for item in row.get("routes") or []:
            route = str(item.get("route") or "").strip().lower()
            if route not in choices:
                continue
            outbound = rc.outbound_for_route(route, routing)
            for domain in item.get("domains") or []:
                domain = str(domain).strip().lower()
                if not domain:
                    continue
                base = {
                    "_admin": True,
                    "_admin_vless": True,
                    "_admin_client_route": True,
                    **auth,
                    "domain": [domain, f"www.{domain}"],
                    "domain_suffix": [f".{domain}"],
                }
                if outbound in bad:
                    rules.append({**base, **rc.unhealthy_rule_action(fail_closed=fc)})
                else:
                    rules.append({**base, "action": "route", "outbound": outbound})
            cidrs = [c for c in (item.get("cidrs") or []) if c]
            if cidrs:
                base = {
                    "_admin": True,
                    "_admin_vless": True,
                    "_admin_client_route": True,
                    **auth,
                    "ip_cidr": cidrs,
                }
                if outbound in bad:
                    rules.append({**base, **rc.unhealthy_rule_action(fail_closed=fc)})
                else:
                    rules.append({**base, "action": "route", "outbound": outbound})

        route = str(row.get("exit") or "").strip().lower()
        all_traffic = bool(row.get("all_traffic"))
        if not route and all_traffic:
            route = str(routing.get("default_exit") or rc.pick_exit_id(routing)).strip().lower()
        if not route or route not in choices:
            continue
        outbound = rc.outbound_for_route(route, routing)
        if all_traffic:
            base = {
                "_admin": True,
                "_admin_vless": True,
                "_admin_client_exit": True,
                "_admin_client_full_exit": True,
                **auth,
            }
            if route == "direct":
                rules.append({**base, "action": "route", "outbound": "direct"})
            elif outbound in bad:
                rules.append({**base, **rc.unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
            continue
        if route != "direct" and outbound == default_outbound:
            continue
        for matchers in templates:
            base = {
                "_admin": True,
                "_admin_vless": True,
                "_admin_client_exit": True,
                **auth,
                **matchers,
            }
            if route == "direct":
                rules.append({**base, "action": "route", "outbound": "direct"})
            elif outbound in bad:
                rules.append({**base, **rc.unhealthy_rule_action(fail_closed=fc)})
            else:
                rules.append({**base, "action": "route", "outbound": outbound})
    return rules


def build_share_uri(
    *,
    uuid_s: str,
    host: str,
    port: int,
    public_key: str,
    short_id: str,
    server_name: str,
    flow: str,
    name: str,
) -> str:
    params = {
        "encryption": "none",
        "flow": flow or ev.DEFAULT_FLOW,
        "security": "reality",
        "sni": server_name or ev.DEFAULT_SERVER_NAME,
        "fp": "chrome",
        "pbk": public_key,
        "sid": short_id or "",
        "type": "tcp",
    }
    query = urlencode(params)
    fragment = quote(name or "vless", safe="")
    return f"vless://{uuid_s}@{host}:{int(port)}?{query}#{fragment}"


def build_inbound(
    *,
    listen_port: int,
    server_name: str,
    dest: str,
    private_key: str,
    short_id: str,
    clients: list[dict[str, Any]],
) -> dict[str, Any]:
    """Собрать sing-box VLESS+Reality inbound для enter."""
    hs_host, hs_port = ev.parse_dest(dest)
    users = [
        {
            "name": row["id"],
            "uuid": row["uuid"],
            "flow": row.get("flow") or ev.DEFAULT_FLOW,
        }
        for row in clients
        if bool(row.get("enabled", True))
    ]
    return {
        "type": "vless",
        "tag": INBOUND_TAG,
        "listen": "::",
        "listen_port": int(listen_port),
        "users": users,
        "tls": {
            "enabled": True,
            "server_name": server_name or ev.DEFAULT_SERVER_NAME,
            "reality": {
                "enabled": True,
                "handshake": {
                    "server": hs_host,
                    "server_port": hs_port,
                },
                "private_key": private_key,
                "short_id": [short_id] if short_id else [""],
            },
        },
    }


def sync_vless_inbound(cfg: dict[str, Any], admin_dir: Path) -> dict[str, Any]:
    """Добавить/обновить/убрать inbound vless-in по protocols + clients."""
    protos = pc.read_protocols(admin_dir)
    block = protos.get("vless_reality") or {}
    inbounds = [row for row in (cfg.get("inbounds") or []) if isinstance(row, dict)]
    others = [row for row in inbounds if row.get("tag") != INBOUND_TAG]
    if not block.get("enabled"):
        cfg["inbounds"] = others
        return cfg
    secrets = vrs.load_secrets(admin_dir)
    if not secrets:
        cfg["inbounds"] = others
        return cfg
    clients = ensure_vpn_ips(admin_dir)
    inbound = build_inbound(
        listen_port=int(block.get("listen_port") or 443),
        server_name=str(block.get("server_name") or ev.DEFAULT_SERVER_NAME),
        dest=str(block.get("dest") or f"{ev.DEFAULT_SERVER_NAME}:443"),
        private_key=secrets["private_key"],
        short_id=secrets.get("short_id") or "",
        clients=clients,
    )
    cfg["inbounds"] = [*others, inbound]
    return cfg


def create_client(
    admin_dir: Path,
    name: str,
    *,
    allow_share: bool = False,
) -> dict[str, Any]:
    name = (name or "").strip()
    if not name or not NAME_RE.match(name):
        raise ValueError(t("err.client_name_required"))
    protos = pc.read_protocols(admin_dir)
    block = protos.get("vless_reality") or {}
    if not block.get("enabled"):
        raise ValueError(t("clients.enable_vless_settings"))
    vrs.ensure_secrets(admin_dir, short_id=str(block.get("short_id") or "") or None)
    from app.clients import clients_config as cc

    clients = ensure_vpn_ips(admin_dir)
    allocated = cc.collect_allocated_vpn_ips(admin_dir)
    for row in clients:
        vip = str(row.get("vpn_ip") or "").strip()
        if vip:
            allocated.add(vip)
    row = {
        "id": _new_id(),
        "name": name,
        "uuid": ev.generate_uuid(),
        "flow": ev.DEFAULT_FLOW,
        "allow_share": bool(allow_share),
        "max_sessions": 0 if allow_share else 1,
        "enabled": True,
        "vpn_ip": cc.next_free_vpn_ip(allocated),
        "created_at": _now(),
    }
    clients.append(row)
    write_clients(admin_dir, clients)
    return get_client_config(admin_dir, row["id"])


def reissue_client(admin_dir: Path, client_id: str) -> dict[str, Any]:
    clients = read_clients(admin_dir)
    found = False
    for row in clients:
        if row["id"] == client_id:
            row["uuid"] = ev.generate_uuid()
            found = True
            break
    if not found:
        raise ValueError(t("err.client_not_found"))
    write_clients(admin_dir, clients)
    return get_client_config(admin_dir, client_id)


def delete_client(admin_dir: Path, client_id: str) -> dict[str, Any]:
    clients = read_clients(admin_dir)
    kept = [row for row in clients if row["id"] != client_id]
    if len(kept) == len(clients):
        raise ValueError(t("err.client_not_found"))
    write_clients(admin_dir, kept)
    return {"ok": True, "client_id": client_id}


def get_client_config(admin_dir: Path, client_id: str) -> dict[str, Any]:
    row = get_client(admin_dir, client_id)
    if not row:
        raise ValueError(t("err.client_not_found"))
    ib = pc.inbound(admin_dir, "vless_reality")
    host = (ib.get("endpoint_host") or "").strip()
    if not host:
        raise ValueError(t("clients.need_endpoint"))
    secrets = vrs.load_secrets(admin_dir) or {}
    public_key = secrets.get("public_key") or ""
    short_id = secrets.get("short_id") or str(ib.get("short_id") or "")
    if not public_key:
        raise ValueError("vless reality secrets missing")
    uri = build_share_uri(
        uuid_s=row["uuid"],
        host=host,
        port=int(ib.get("listen_port") or 443),
        public_key=public_key,
        short_id=short_id,
        server_name=str(ib.get("server_name") or ev.DEFAULT_SERVER_NAME),
        flow=row.get("flow") or ev.DEFAULT_FLOW,
        name=row["name"],
    )
    qr_png = ""
    try:
        qr_png = qr_util.amnezia_qr_png_b64(uri, scale=5)
    except ValueError:
        qr_png = ""
    return {
        "ok": True,
        "client_id": row["id"],
        "client_name": row["name"],
        "tunnel_type": "vless",
        "uuid": row["uuid"],
        "allow_share": bool(row.get("allow_share")),
        "max_sessions": int(row.get("max_sessions") or 0),
        "vpn_ip": str(row.get("vpn_ip") or ""),
        "uri": uri,
        "config": uri,
        "vpn_link": uri,
        "native_config": uri,
        "qr_png": qr_png,
        "server_name": ib.get("server_name"),
        "dest": ib.get("dest"),
        "endpoint_host": host,
        "listen_port": ib.get("listen_port"),
        "public_key": public_key,
        "short_id": short_id,
        "flow": row.get("flow") or ev.DEFAULT_FLOW,
    }


def session_limits(admin_dir: Path) -> dict[str, int]:
    """client_id → max_sessions (0 = unlimited / skip)."""
    out: dict[str, int] = {}
    for row in read_clients(admin_dir):
        if row.get("allow_share"):
            out[row["id"]] = 0
        else:
            out[row["id"]] = int(row.get("max_sessions") or 1)
    return out


def pick_excess_connection_ids(
    connections: list[dict[str, Any]],
    limits: dict[str, int],
    *,
    inbound_tag: str = INBOUND_TAG,
) -> list[str]:
    """Вернуть id коннектов на закрытие (оставить newest в пределах лимита)."""
    by_user: dict[str, list[dict[str, Any]]] = {}
    for conn in connections:
        if not isinstance(conn, dict):
            continue
        meta = conn.get("metadata") or {}
        inbound = str(meta.get("inbound") or meta.get("inboundName") or "").strip()
        if inbound and inbound != inbound_tag:
            continue
        user = str(meta.get("user") or "").strip()
        if not user or user not in limits:
            continue
        max_s = limits[user]
        if max_s <= 0:
            continue
        cid = str(conn.get("id") or "").strip()
        if not cid:
            continue
        src = str(meta.get("sourceIP") or meta.get("sourceIp") or "").strip()
        start = str(conn.get("start") or "")
        by_user.setdefault(user, []).append(
            {"id": cid, "src": src, "start": start},
        )

    kill: list[str] = []
    for user, items in by_user.items():
        max_s = limits.get(user, 1)
        if max_s <= 0:
            continue
        # Unique source IPs: keep newest max_s sources, kill rest.
        by_src: dict[str, list[dict[str, Any]]] = {}
        for item in items:
            by_src.setdefault(item["src"] or item["id"], []).append(item)
        # Sort sources by newest connection start desc
        ranked = sorted(
            by_src.items(),
            key=lambda kv: max((x.get("start") or "") for x in kv[1]),
            reverse=True,
        )
        for src, conns in ranked[max_s:]:
            _ = src
            for c in conns:
                kill.append(c["id"])
    return kill
