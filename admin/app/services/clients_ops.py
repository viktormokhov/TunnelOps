"""VPN clients CRUD, stats, and runtime toggles."""
import contextvars
import json
import threading
from pathlib import Path

from app.i18n import t

from app.clients import amnezia_clients as ac
from app.clients import clients_config as cc
from app.clients import clients_live as cl
from app.config.settings import settings
from app.protocols import protocols_config as pcfg
from app.routing import route_presets as rp
from app.routing import route_suggest as rs
from app.routing import routing_config as rc
from app.traffic import access_policy as ap
from app.traffic import client_dest_history as cdh
from app.traffic import site_traffic as st
from app.traffic import traffic_policy as tp
from app.traffic import traffic_stats as ts

from . import _common
from ._common import ensure_admin_files
from .access import _apply_access_policy, get_access_policy, suggested_client_endpoint
from .apply import _mark, _reload_singbox, apply_changes
from .routing_events import invalidate_routing_cache
from .routing_settings import _apply_disabled_iptables, _write_traffic_policy, _write_traffic_rates
from .singbox_util import _sanitize_singbox_config

def set_client_lan_access(vpn_ip: str, enabled: bool, gateway: str | None = None) -> dict:
    if not settings.enable_lan_access:
        raise ValueError(t("err.lan_disabled"))
    ensure_admin_files()
    policy = ap.set_lan_for_client(_common.ADMIN_DIR, vpn_ip, enabled, gateway=gateway)
    step = _apply_access_policy(policy)
    steps = [step]
    try:
        applied = apply_changes()
        steps.append("sing-box: OK" if (applied or {}).get("ok") else f"sing-box: {applied}")
    except Exception as exc:  # noqa: BLE001
        steps.append(f"sing-box: {exc}")
    return {
        "ok": step.startswith("access-policy: OK"),
        "vpn_ip": vpn_ip,
        "lan_enabled": enabled,
        "gateway": gateway or "",
        "policy": policy,
        "lan_access": ap.lan_access_snapshot(policy),
        "steps": steps,
    }


def set_client_admin_access(vpn_ip: str, enabled: bool) -> dict:
    ensure_admin_files()
    policy = ap.set_admin_for_client(_common.ADMIN_DIR, vpn_ip, enabled)
    step = _apply_access_policy(policy)
    return {
        "ok": step.startswith("access-policy: OK"),
        "vpn_ip": vpn_ip,
        "admin_enabled": enabled,
        "policy": policy,
        "steps": [step],
    }


def get_clients_settings() -> dict:
    ensure_admin_files()
    cdh.ingest_current_sources(_common.ADMIN_DIR)
    if cc.prune_orphan_client_meta(_common.ADMIN_DIR):
        stored = cc.read_clients_file(_common.ADMIN_DIR)
        _write_traffic_policy(stored.get("blocks", []), stored.get("disabled", []))
        _write_traffic_rates(stored.get("rate_limits", []))
        apply_changes()
    stored = cc.read_clients_file(_common.ADMIN_DIR)
    routing = rc.read_routing(_common.ADMIN_DIR)
    policy = get_access_policy()
    return {
        "clients": cc.list_merged_clients(_common.ADMIN_DIR),
        "aliases": stored.get("aliases", []),
        "client_meta": stored.get("client_meta", []),
        "blocks": stored.get("blocks", []),
        "site_blocks": stored.get("site_blocks", []),
        "client_exits": stored.get("client_exits", []),
        "client_routes": stored.get("client_routes", []),
        "rate_limits": stored.get("rate_limits", []),
        "disabled": stored.get("disabled", []),
        "block_catalog": tp.block_catalog(),
        "ndpi_catalog": tp.ndpi_catalog(),
        "access_policy": policy,
        "protocols": pcfg.read_protocols(_common.ADMIN_DIR),
        "suggested_endpoint": suggested_client_endpoint(),
        "features": {"lan_access": bool(settings.enable_lan_access)},
        "route_choices": list(rc.route_choices(routing).values()),
        "default_exit": routing["default_exit"],
        "lan_access": ap.lan_access_snapshot(policy),
    }


def get_client_site_stats(
    period: str = "day",
    vpn_ip: str | None = None,
    limit: int = 10,
) -> dict:
    ensure_admin_files()
    return st.client_site_stats(
        _common.ADMIN_DIR,
        period=period,
        vpn_ip=(vpn_ip or "").strip() or None,
        limit=limit,
    )


def get_client_dest_history(
    vpn_ip: str | None = None,
    limit: int = 100,
) -> dict:
    ensure_admin_files()
    return cdh.client_dest_history(
        _common.ADMIN_DIR,
        vpn_ip=(vpn_ip or "").strip() or None,
        limit=limit,
    )


_CLEAR_SCOPES = frozenset({"sites", "dest", "traffic", "all"})



def suggest_client_route(vpn_ip: str, seed: str) -> dict:
    ensure_admin_files()
    vpn_ip = (vpn_ip or "").strip()
    if not vpn_ip or not cc.IP_RE.match(vpn_ip):
        raise ValueError(t("err.vpn_ip"))
    routing = rc.read_routing(_common.ADMIN_DIR)
    known = [r["domain"] for r in routing.get("domain_routes", [])]
    try:
        geo_path = Path(_common.ADMIN_DIR) / "geo-blocked-domains.txt"
        if geo_path.exists():
            for line in geo_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    known.append(line.split()[0])
    except OSError:
        pass
    history_hosts: list[str] = []
    try:
        stats = st.client_site_stats(_common.ADMIN_DIR, period="day", vpn_ip=vpn_ip, limit=100)
        for row in stats.get("sites") or stats.get("items") or []:
            host = row.get("domain") or row.get("host") or row.get("site")
            if host:
                history_hosts.append(str(host))
    except Exception:
        pass
    return rs.suggest_routes(
        seed=seed,
        vpn_ip=vpn_ip,
        admin_dir=_common.ADMIN_DIR,
        history_hosts=history_hosts,
        known_domains=known,
    )


def list_route_presets() -> dict:
    return {"presets": rp.list_presets()}

def clear_client_stats(vpn_ip: str, scope: str = "all") -> dict:
    ensure_admin_files()
    vpn_ip = (vpn_ip or "").strip()
    if not vpn_ip or not cc.IP_RE.match(vpn_ip):
        raise ValueError(t("err.vpn_ip"))
    scope = (scope or "all").strip().lower()
    if scope not in _CLEAR_SCOPES:
        raise ValueError(t("err.scope", scopes=", ".join(sorted(_CLEAR_SCOPES))))

    cleared: dict[str, dict[str, int]] = {}
    if scope in ("sites", "all"):
        cleared["site_stats"] = st.clear_client_site_stats(_common.ADMIN_DIR, vpn_ip)
    if scope in ("dest", "all"):
        cleared["dest_history"] = cdh.clear_client_history(_common.ADMIN_DIR, vpn_ip)
    if scope in ("traffic", "all"):
        cleared["traffic_stats"] = ts.clear_client_traffic_history(_common.ADMIN_DIR, vpn_ip)
    return {
        "ok": True,
        "vpn_ip": vpn_ip,
        "scope": scope,
        "cleared": cleared,
    }



def apply_disabled_runtime(disabled: list[str]) -> dict:
    """Apply client on/off fast: iptables now, sing-box reload in background."""
    ensure_admin_files()
    results: list[str] = []
    stored = cc.read_clients_file(_common.ADMIN_DIR)
    blocks = stored.get("blocks", [])
    disabled = tp.normalize_disabled(disabled)
    _write_traffic_policy(blocks, disabled)

    policy_payload = json.dumps({"blocks": blocks, "disabled": disabled}, sort_keys=True, ensure_ascii=False)
    msg = _apply_disabled_iptables(disabled)
    results.append(msg)
    if "OK" in msg or msg.startswith("iptables disabled: OK"):
        _mark("iptables-disabled", policy_payload)

    cfg = json.loads(_common.CONFIG_FILE.read_text(encoding="utf-8"))
    rules = list(cfg.setdefault("route", {}).get("rules", []))
    rules = [rule for rule in rules if not rule.get("_admin_disabled")]
    disabled_rules = tp.build_disabled_client_rules(disabled)
    sniff_idx = next((i for i, rule in enumerate(rules) if rule.get("action") == "sniff"), 0)
    cfg["route"]["rules"] = rules[: sniff_idx + 1] + disabled_rules + rules[sniff_idx + 1 :]
    clean_cfg = _sanitize_singbox_config(json.loads(json.dumps(cfg)))
    _common.CONFIG_FILE.write_text(
        json.dumps(clean_cfg, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    results.append(f"disabled: {len(disabled)}")
    results.append(t("apply.singbox_reload"))

    def _bg() -> None:
        try:
            _reload_singbox()
            invalidate_routing_cache()
        except Exception:
            pass

    threading.Thread(target=contextvars.copy_context().run, args=(_bg,), daemon=True).start()
    return {
        "ok": "OK" in msg or msg.startswith("iptables disabled: OK"),
        "steps": results,
    }


def set_client_enabled(vpn_ip: str, enabled: bool) -> dict:
    ensure_admin_files()
    vpn_ip = (vpn_ip or "").strip()
    if not vpn_ip:
        raise ValueError(t("err.vpn_ip_required"))

    stored = cc.read_clients_file(_common.ADMIN_DIR)
    disabled = set(cc.read_disabled(_common.ADMIN_DIR))
    if enabled:
        disabled.discard(vpn_ip)
    else:
        disabled.add(vpn_ip)
    stored["disabled"] = sorted(disabled)
    cc.write_clients(_common.ADMIN_DIR, stored)
    result = apply_disabled_runtime(stored["disabled"])
    return {
        "ok": result.get("ok", True),
        "vpn_ip": vpn_ip,
        "enabled": enabled,
        "disabled": stored["disabled"],
        "clients": cc.list_merged_clients(_common.ADMIN_DIR),
        "steps": result.get("steps", []),
    }


def save_clients_settings(body: dict) -> dict:
    ensure_admin_files()
    cc.write_clients_payload(_common.ADMIN_DIR, body)
    # VLESS policies live in vless_clients.json (auth_user rules) — never in Amnezia IP maps.
    from app.clients import vless_clients as vc

    vc.apply_policies_from_payload(_common.ADMIN_DIR, body.get("vless_policies") or [])
    stored = cc.read_clients_file(_common.ADMIN_DIR)
    _write_traffic_policy(stored.get("blocks", []), stored.get("disabled", []))
    _write_traffic_rates(stored.get("rate_limits", []))
    result = apply_changes()
    return {
        "ok": result.get("ok", True),
        "clients": cc.list_merged_clients(_common.ADMIN_DIR),
        "aliases": stored.get("aliases", []),
        "client_meta": stored.get("client_meta", []),
        "blocks": stored.get("blocks", []),
        "site_blocks": stored.get("site_blocks", []),
        "client_exits": stored.get("client_exits", []),
        "client_routes": stored.get("client_routes", []),
        "rate_limits": stored.get("rate_limits", []),
        "disabled": stored.get("disabled", []),
        "block_catalog": tp.block_catalog(),
        "ndpi_catalog": tp.ndpi_catalog(),
        "steps": result.get("steps", []),
    }


def _with_vpn_qr(payload: dict) -> dict:
    from app.clients.amnezia_vpn_link_codec import decode_vpn_link, encode_amnezia_qr_chunks
    from app.clients.qr_util import amnezia_qr_png_b64

    link = (payload.get("vpn_link") or "").strip()
    if link:
        payload = dict(payload)
        config = decode_vpn_link(link)
        chunk_payloads = encode_amnezia_qr_chunks(config)
        qr_codes = [
            {
                "index": idx,
                "total": len(chunk_payloads),
                "png": amnezia_qr_png_b64(chunk_text),
            }
            for idx, chunk_text in enumerate(chunk_payloads)
        ]
        payload["qr_codes"] = qr_codes
        payload["qr_chunk_total"] = len(chunk_payloads)
        if qr_codes:
            payload["qr_png"] = qr_codes[0]["png"]
    return payload


def _with_conf_qr(payload: dict) -> dict:
    """QR из native .conf (WireGuard / stock-клиенты)."""
    conf = (payload.get("native_config") or "").strip()
    if not conf:
        return payload
    from app.clients.qr_util import amnezia_qr_png_b64

    out = dict(payload)
    try:
        png = amnezia_qr_png_b64(conf, scale=5)
    except Exception:
        return out
    out["qr_png"] = png
    out["qr_codes"] = [{"index": 0, "total": 1, "png": png}]
    out["qr_chunk_total"] = 1
    return out


def create_amnezia_client(name: str) -> dict:
    cl._amnezia_cache_at = 0.0
    cl._amnezia_cache.clear()
    allocated = cc.collect_allocated_vpn_ips(_common.ADMIN_DIR)
    result = ac.create_client(name, allocated_ips=allocated)
    result["tunnel_type"] = "amnezia"
    vpn_ip = (result.get("vpn_ip") or "").strip()
    if vpn_ip:
        # Recycled IP must not inherit previous user's site/dest/traffic history.
        clear_client_stats(vpn_ip, scope="all")
    return _with_vpn_qr(result)


def create_vpn_client(
    name: str,
    tunnel_type: str = "amnezia",
    *,
    allow_share: bool = False,
) -> dict:
    tunnel_type = (tunnel_type or "amnezia").strip().lower()
    protos = pcfg.read_protocols(_common.ADMIN_DIR)
    if tunnel_type in ("vless", "vless_reality", "vless-reality"):
        if not (protos.get("vless_reality") or {}).get("enabled"):
            raise ValueError(t("clients.enable_vless_settings"))
        from app.clients import vless_clients as vc

        result = vc.create_client(
            _common.ADMIN_DIR,
            name,
            allow_share=allow_share,
        )
        try:
            apply_changes()
        except Exception as exc:  # noqa: BLE001
            result["apply_error"] = str(exc)
        else:
            result["apply"] = "ok"
        return result
    if tunnel_type in ("wireguard", "wg", "plain"):
        if not (protos.get("wireguard") or {}).get("enabled"):
            raise ValueError(t("clients.enable_wg_settings"))
        from app.clients import wg_clients as wgc

        cl._amnezia_cache_at = 0.0
        cl._amnezia_cache.clear()
        allocated = cc.collect_allocated_vpn_ips(_common.ADMIN_DIR)
        result = wgc.create_client(name, allocated_ips=allocated)
        vpn_ip = (result.get("vpn_ip") or "").strip()
        if vpn_ip:
            clear_client_stats(vpn_ip, scope="all")
        return _with_conf_qr(result)
    if not (protos.get("amnezia") or {}).get("enabled"):
        raise ValueError(t("clients.enable_awg_settings"))
    return create_amnezia_client(name)


def get_amnezia_client_config(client_id: str) -> dict:
    cl._amnezia_cache_at = 0.0
    cl._amnezia_cache.clear()
    from app.clients import vless_clients as vc
    from app.clients import wg_clients as wgc

    if vc.get_client(_common.ADMIN_DIR, client_id):
        return vc.get_client_config(_common.ADMIN_DIR, client_id)
    for row in wgc.list_clients():
        if row.get("client_id") == client_id:
            return _with_conf_qr(wgc.get_client_config(client_id))
    return _with_vpn_qr(ac.get_client_config(client_id))


def reissue_amnezia_client(client_id: str) -> dict:
    cl._amnezia_cache_at = 0.0
    cl._amnezia_cache.clear()
    from app.clients import vless_clients as vc
    from app.clients import wg_clients as wgc

    if vc.get_client(_common.ADMIN_DIR, client_id):
        result = vc.reissue_client(_common.ADMIN_DIR, client_id)
        try:
            apply_changes()
        except Exception as exc:  # noqa: BLE001
            result["apply_error"] = str(exc)
        else:
            result["apply"] = "ok"
        return result
    for row in wgc.list_clients():
        if row.get("client_id") == client_id:
            allocated = cc.collect_allocated_vpn_ips(_common.ADMIN_DIR)
            return _with_conf_qr(wgc.reissue_client(client_id, allocated_ips=allocated))
    allocated = cc.collect_allocated_vpn_ips(_common.ADMIN_DIR)
    return _with_vpn_qr(ac.reissue_client(client_id, allocated_ips=allocated))


def purge_deleted_client_data(vpn_ip: str) -> dict:
    """Remove all admin state keyed by VPN IP so a recycled IP starts clean."""
    ensure_admin_files()
    vpn_ip = (vpn_ip or "").strip()
    if not vpn_ip or not cc.IP_RE.match(vpn_ip):
        raise ValueError(t("err.vpn_ip"))

    stored = cc.read_clients_file(_common.ADMIN_DIR)
    before = {
        "aliases": list(stored.get("aliases", [])),
        "blocks": list(stored.get("blocks", [])),
        "site_blocks": list(stored.get("site_blocks", [])),
        "client_exits": list(stored.get("client_exits", [])),
        "rate_limits": list(stored.get("rate_limits", [])),
        "disabled": list(stored.get("disabled", [])),
        "reserved_ips": list(cc.read_reserved_ips(_common.ADMIN_DIR)),
    }
    stored["aliases"] = [a for a in stored.get("aliases", []) if a.get("vpn_ip") != vpn_ip]
    stored["blocks"] = [b for b in stored.get("blocks", []) if b.get("vpn_ip") != vpn_ip]
    stored["site_blocks"] = [b for b in stored.get("site_blocks", []) if b.get("vpn_ip") != vpn_ip]
    stored["client_exits"] = [e for e in stored.get("client_exits", []) if e.get("vpn_ip") != vpn_ip]
    stored["rate_limits"] = [r for r in stored.get("rate_limits", []) if r.get("vpn_ip") != vpn_ip]
    stored["disabled"] = [ip for ip in stored.get("disabled", []) if ip != vpn_ip]
    stored["reserved_ips"] = [
        item
        for item in cc.read_reserved_ips(_common.ADMIN_DIR)
        if str(item.get("vpn_ip", "")).strip() != vpn_ip
    ]
    meta_removed = (
        stored["aliases"] != before["aliases"]
        or stored["blocks"] != before["blocks"]
        or stored["site_blocks"] != before["site_blocks"]
        or stored["client_exits"] != before["client_exits"]
        or stored["rate_limits"] != before["rate_limits"]
        or stored["disabled"] != before["disabled"]
        or stored["reserved_ips"] != before["reserved_ips"]
    )
    if meta_removed:
        cc.write_clients(_common.ADMIN_DIR, stored)
        _write_traffic_policy(stored.get("blocks", []), stored.get("disabled", []))
        _write_traffic_rates(stored.get("rate_limits", []))

    stats = clear_client_stats(vpn_ip, scope="all")["cleared"]
    return {
        "ok": True,
        "vpn_ip": vpn_ip,
        "meta_removed": meta_removed,
        "stats": stats,
    }


def delete_amnezia_client(client_id: str) -> dict:
    cl._amnezia_cache_at = 0.0
    cl._amnezia_cache.clear()
    from app.clients import vless_clients as vc
    from app.clients import wg_clients as wgc

    if vc.get_client(_common.ADMIN_DIR, client_id):
        out = vc.delete_client(_common.ADMIN_DIR, client_id)
        try:
            out["apply"] = apply_changes()
        except Exception as exc:  # noqa: BLE001
            out["apply_error"] = str(exc)
        return out

    def _after_delete(result: dict) -> dict:
        out = dict(result)
        vpn_ip = (out.get("vpn_ip") or "").strip()
        if not vpn_ip:
            return out
        try:
            out["purged"] = purge_deleted_client_data(vpn_ip)
        except Exception as exc:  # noqa: BLE001 — delete already done; surface purge soft-fail
            out["purge_error"] = str(exc)
        # Drop admin/LAN ACL for recycled IP (best-effort)
        try:
            policy = ap.read_policy(_common.ADMIN_DIR)
            admins = [ip for ip in (policy.get("admin_ips") or []) if ip != vpn_ip]
            lans_in = list(policy.get("lans") or [])
            lans_out: list[dict] = []
            for lan in lans_in:
                if str(lan.get("gateway") or "") == vpn_ip:
                    continue
                allow = [ip for ip in (lan.get("allow") or []) if ip != vpn_ip]
                lans_out.append({**lan, "allow": allow})
            changed = admins != list(policy.get("admin_ips") or []) or lans_out != lans_in
            if changed:
                policy["admin_ips"] = admins
                policy["lans"] = lans_out
                ap.write_policy(_common.ADMIN_DIR, policy)
                out["access_policy"] = _apply_access_policy(policy)
        except Exception as exc:  # noqa: BLE001
            out["access_policy_error"] = str(exc)
        try:
            out["apply"] = apply_changes()
        except Exception as exc:  # noqa: BLE001 — peer already removed
            out["apply_error"] = str(exc)
        return out

    for row in wgc.list_clients():
        if row.get("client_id") == client_id:
            return _after_delete(wgc.delete_client(client_id))

    return _after_delete(ac.delete_client(client_id))

