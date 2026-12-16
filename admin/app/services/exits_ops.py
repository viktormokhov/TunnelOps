"""Exit server provisioning and LLM settings."""
import json
import time

from app.exits import exit_jobs as ej
from app.exits import exit_provision as ep
from app.exits import exit_tunnel as et
from app.routing import route_suggest as rs
from app.routing import routing_config as rc
from app.routing import secret_store as ss

from . import _common
from ._common import ensure_admin_files

def get_llm_settings() -> dict:
    ensure_admin_files()
    return ss.read_llm_settings(_common.ADMIN_DIR)


def test_llm_settings() -> dict:
    ensure_admin_files()
    from app.routing import secret_store as ss

    creds = ss.resolve_llm_credentials(_common.ADMIN_DIR)
    return rs.test_llm_connection(credentials=creds)


def save_llm_settings(body: dict) -> dict:
    ensure_admin_files()
    return ss.write_llm_settings(_common.ADMIN_DIR, body or {})

_reconciled_admin_dirs: set[str] = set()


def _reconcile_exit_jobs() -> None:
    """Once per process: jobs left pending/running by a previous process are dead."""
    key = str(_common.ADMIN_DIR)
    if key in _reconciled_admin_dirs:
        return
    _reconciled_admin_dirs.add(key)
    ej.reconcile_stale_jobs(_common.ADMIN_DIR)


def provision_exit(body: dict) -> dict:
    ensure_admin_files()
    _reconcile_exit_jobs()
    job = ep.start_provision_job(_common.ADMIN_DIR, body or {})
    return {"ok": True, "job_id": job["id"]}


def get_exit_job(job_id: str) -> dict | None:
    ensure_admin_files()
    _reconcile_exit_jobs()
    job_id = (job_id or "").strip()
    if not job_id:
        return None
    for attempt in range(3):
        try:
            return ej.get_job(_common.ADMIN_DIR, job_id)
        except FileNotFoundError:
            return None
        except json.JSONDecodeError:
            if attempt < 2:
                time.sleep(0.05)
    return None


def delete_exit_server(exit_id: str) -> dict:
    ensure_admin_files()
    _reconcile_exit_jobs()
    job = ep.start_delete_job(_common.ADMIN_DIR, exit_id)
    return {"ok": True, "job_id": job["id"]}


def attach_exit_link_meta(row: dict) -> None:
    """Добавить route_internal / internal_subnet из secrets (для UI списка exit)."""
    from app.config.settings import settings
    from app.exits import exit_secrets as es

    exit_id = str(row.get("id") or "").strip()
    if not exit_id or row.get("builtin"):
        row["route_internal"] = False
        row["internal_subnet"] = ""
        return
    sec = es.load_secrets(_common.ADMIN_DIR, exit_id) or {}
    try:
        ssh_port = int(sec.get("ssh_port") or 22)
    except (TypeError, ValueError):
        ssh_port = 22
    if 1 <= ssh_port <= 65535:
        row["ssh_port"] = ssh_port
    proto = str(row.get("protocol") or "awg").lower()
    if "route_internal" in sec:
        row["route_internal"] = bool(sec.get("route_internal"))
        row["internal_subnet"] = str(sec.get("internal_subnet") or "") if row["route_internal"] else ""
        return
    # Старые AWG/WG без флага — внутренняя сеть была всегда.
    if proto in ("awg", "wireguard", "wg"):
        row["route_internal"] = True
        row["internal_subnet"] = str(sec.get("internal_subnet") or settings.vpn_subnet)
    else:
        row["route_internal"] = False
        row["internal_subnet"] = ""


def list_exits_overview() -> list[dict]:
    ensure_admin_files()
    _reconcile_exit_jobs()
    routing = rc.read_routing(_common.ADMIN_DIR)
    items: list[dict] = []
    for row in et.load_routing_tunnels(_common.ADMIN_DIR, routing):
        item = dict(row)
        exit_id = str(item.get("id", "")).strip()
        if exit_id:
            active = ej.find_active_job_for_exit(_common.ADMIN_DIR, exit_id)
            if active:
                item["active_job"] = active
        attach_exit_link_meta(item)
        items.append(item)
    return items


def path_check_exit(
    exit_id: str,
    *,
    throughput: bool = True,
    size_mb: int = 5,
) -> dict:
    """Enter→exit speedtest (latency + optional Mbps)."""
    from app.exits import exit_path as ep

    ensure_admin_files()
    return ep.path_check_exit(
        _common.ADMIN_DIR,
        exit_id,
        throughput=throughput,
        size_mb=size_mb,
    )


def path_check_exits(*, throughput: bool = False) -> dict:
    """Latency for used exits (throughput off by default — too slow for bulk)."""
    from app.exits import exit_path as ep

    ensure_admin_files()
    return ep.path_check_all(_common.ADMIN_DIR, throughput=throughput)


def exit_host_health(exit_id: str, *, force: bool = False) -> dict:
    """OS/kernel/apt/docker на exit по SSH (кэш ~10 мин)."""
    from app.exits import exit_host_health as ehh

    ensure_admin_files()
    return ehh.collect_exit_host_health(
        _common.ADMIN_DIR,
        exit_id,
        force=force,
    )


def get_exit_connection(exit_id: str) -> dict:
    """Маскированные ключи туннеля + SSH-метаданные для UI."""
    from app.exits import exit_secrets as es

    ensure_admin_files()
    eid = (exit_id or "").strip().lower()
    if not eid:
        raise ValueError("exit_id required")
    routing = rc.read_routing(_common.ADMIN_DIR)
    row = next(
        (
            r
            for r in et.load_routing_tunnels(_common.ADMIN_DIR, routing)
            if str(r.get("id") or "").strip().lower() == eid
        ),
        None,
    )
    if not row:
        raise ValueError(f"exit not found: {eid}")
    sec = es.load_secrets(_common.ADMIN_DIR, eid) or {}
    tun = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else {}
    has_priv = bool(
        (tun and tun.get("private_key"))
        or sec.get("enter_private_key")
    )
    auth_mode = str(sec.get("auth_mode") or "").strip().lower()
    if auth_mode not in {"key", "password"}:
        if sec.get("ssh_private_key"):
            auth_mode = "key"
        elif sec.get("ssh_password"):
            auth_mode = "password"
        else:
            auth_mode = "key"
    return {
        "ok": True,
        "exit_id": eid,
        "protocol": row.get("protocol") or "awg",
        "interface": row.get("interface") or "",
        "tunnel": tun or None,
        "has_private_key": has_priv,
        "ssh": {
            "ssh_host": str(sec.get("ssh_host") or ""),
            "ssh_port": sec.get("ssh_port") or 22,
            "ssh_user": str(sec.get("ssh_user") or "root"),
            "auth_mode": auth_mode,
            "has_key": bool(sec.get("ssh_private_key")),
            "has_password": bool(sec.get("ssh_password")),
        },
    }


def _push_remote_awg_conf(exit_id: str, obfuscation: dict, sec: dict) -> str:
    """Перезаписать awg-exit.conf на remote при смене obfuscation."""
    from app.config.settings import settings
    from app.exits import exit_remote_conf as erc
    from app.exits import exit_subnet as esub
    from app.exits.exit_provision_remote import (
        remote_configure_exit,
        ssh_connect_from_secrets,
    )

    if not sec.get("exit_private_key") or not sec.get("enter_public_key"):
        return "exit remote: skip (no exit keys)"
    if not sec.get("ssh_host"):
        return "exit remote: skip (no ssh)"
    try:
        n = int(sec["subnet_n"])
        listen_port = int(sec["listen_port"])
    except (KeyError, TypeError, ValueError):
        return "exit remote: skip (no subnet/port)"
    # Старые secrets без флага — сохраняем прежнее поведение (VPN_SUBNET на exit).
    if "route_internal" in sec:
        internal = (
            esub.normalize_internal_subnet(sec.get("internal_subnet"))
            if sec.get("route_internal")
            else None
        )
    else:
        internal = esub.normalize_internal_subnet(settings.vpn_subnet)
    conf = erc.render_exit_server_conf(
        private_key=str(sec["exit_private_key"]),
        address=esub.exit_address(n),
        listen_port=listen_port,
        peer_public_key=str(sec["enter_public_key"]),
        peer_allowed_ips=esub.peer_allowed_ips(n, internal),
        obfuscation=obfuscation,
    )
    logs: list[str] = []
    client = ssh_connect_from_secrets(sec)
    try:
        remote_configure_exit(
            client=client,
            exit_id=exit_id,
            image=settings.exit_awg_image,
            conf_text=conf,
            listen_port=listen_port,
            log=logs.append,
            internal_subnet=internal,
        )
    finally:
        try:
            client.close()
        except Exception:
            pass
    return "exit remote: obfuscation synced"


def update_exit_connection(exit_id: str, body: dict) -> dict:
    """Обновить AWG tunnel и/или SSH secrets; применить conf при смене туннеля."""
    from app.exits import exit_secrets as es

    ensure_admin_files()
    eid = (exit_id or "").strip().lower()
    if not eid:
        raise ValueError("exit_id required")
    payload = body if isinstance(body, dict) else {}
    routing = rc.read_routing(_common.ADMIN_DIR)
    customs = list(routing.get("custom_exits") or [])
    idx = next(
        (i for i, r in enumerate(customs) if str(r.get("id") or "").strip().lower() == eid),
        None,
    )
    if idx is None:
        raise ValueError(f"exit not found: {eid}")

    row = dict(customs[idx])
    proto = str(row.get("protocol") or "awg").lower()
    steps: list[str] = []
    previous_exits = list(customs)
    obf_changed = False
    merged_obf: dict = {}

    tun_in = payload.get("tunnel")
    if isinstance(tun_in, dict) and proto in {"awg", "wireguard"}:
        prev_tun = row.get("tunnel") if isinstance(row.get("tunnel"), dict) else None
        sec = es.load_secrets(_common.ADMIN_DIR, eid) or {}
        base = dict(prev_tun or {})
        if not base.get("private_key") and sec.get("enter_private_key"):
            base["private_key"] = sec["enter_private_key"]
        if not base.get("peer_public_key") and sec.get("exit_public_key"):
            base["peer_public_key"] = sec["exit_public_key"]
        if proto == "awg" and isinstance(tun_in.get("obfuscation"), dict):
            tun_in = dict(tun_in)
            tun_in["obfuscation"] = et.require_awg_obfuscation(tun_in.get("obfuscation"))
        merged = et.merge_tunnel(tun_in, base)
        if not merged:
            raise ValueError("invalid tunnel (need endpoint + peer_public_key)")
        if proto == "awg":
            merged_obf = et.require_awg_obfuscation(merged.get("obfuscation"))
            merged = dict(merged)
            merged["obfuscation"] = merged_obf
            prev_obf = et.normalize_obfuscation(
                prev_tun.get("obfuscation") if isinstance(prev_tun, dict) else None,
            )
            obf_changed = prev_obf != merged_obf
        elif proto in {"wireguard", "wg"}:
            merged = dict(merged)
            merged["obfuscation"] = {}
        priv = str(tun_in.get("private_key") or "").strip()
        if priv and priv != et.MASKED_KEY:
            es.merge_secrets(_common.ADMIN_DIR, eid, {"enter_private_key": priv})
            merged = dict(merged)
            merged["private_key"] = priv
        elif not merged.get("private_key") and sec.get("enter_private_key"):
            merged = dict(merged)
            merged["private_key"] = sec["enter_private_key"]
        if not merged.get("private_key"):
            raise ValueError("private_key required (paste or generate)")
        peer = str(merged.get("peer_public_key") or "").strip()
        if peer:
            es.merge_secrets(_common.ADMIN_DIR, eid, {"exit_public_key": peer})
        if obf_changed:
            es.merge_secrets(_common.ADMIN_DIR, eid, {"obfuscation": merged_obf})
        row["tunnel"] = merged
        customs[idx] = row
        routing = dict(routing)
        routing["custom_exits"] = customs
        routing = rc.write_routing(_common.ADMIN_DIR, routing)
        steps.extend(
            et.sync_custom_tunnels(
                routing.get("custom_exits", []),
                previous_exits=previous_exits,
                restart_container=False,
                admin_dir=_common.ADMIN_DIR,
            )
        )
        if obf_changed:
            sec = es.load_secrets(_common.ADMIN_DIR, eid) or {}
            try:
                steps.append(_push_remote_awg_conf(eid, merged_obf, sec))
            except Exception as exc:  # noqa: BLE001 — показать в steps, enter уже обновлён
                steps.append(f"exit remote: failed ({exc})")

    ssh_in = payload.get("ssh")
    if isinstance(ssh_in, dict):
        patch: dict = {}
        for key in ("ssh_host", "ssh_user", "ssh_private_key", "ssh_password"):
            if key not in ssh_in:
                continue
            val = ssh_in.get(key)
            if val is None:
                continue
            text = str(val).strip()
            if key in {"ssh_private_key", "ssh_password"} and not text:
                continue
            patch[key] = text
        if "ssh_port" in ssh_in:
            try:
                patch["ssh_port"] = int(ssh_in.get("ssh_port") or 22)
            except (TypeError, ValueError):
                patch["ssh_port"] = 22
        mode_in = str(ssh_in.get("auth_mode") or "").strip().lower()
        if mode_in in {"key", "password"}:
            patch["auth_mode"] = mode_in
        if patch:
            # Новый секрет задаёт режим; иначе — явный auth_mode или уже сохранённый.
            if patch.get("ssh_private_key"):
                patch["auth_mode"] = "key"
            elif patch.get("ssh_password"):
                patch["auth_mode"] = "password"
            elif "auth_mode" not in patch:
                existing = es.load_secrets(_common.ADMIN_DIR, eid) or {}
                mode = str(existing.get("auth_mode") or "").strip().lower()
                if mode not in {"key", "password"}:
                    if existing.get("ssh_private_key"):
                        patch["auth_mode"] = "key"
                    elif existing.get("ssh_password"):
                        patch["auth_mode"] = "password"
                    else:
                        raise ValueError("auth_mode required: set ssh key or password")
            existing = es.load_secrets(_common.ADMIN_DIR, eid) or {}
            final_mode = str(patch.get("auth_mode") or existing.get("auth_mode") or "").lower()
            if final_mode == "key" and not (
                patch.get("ssh_private_key") or existing.get("ssh_private_key")
            ):
                raise ValueError("ssh_private_key required for key auth")
            if final_mode == "password" and not (
                patch.get("ssh_password") or existing.get("ssh_password")
            ):
                raise ValueError("ssh_password required for password auth")
            es.merge_secrets(_common.ADMIN_DIR, eid, patch)
            steps.append("ssh secrets: updated")

    return {
        "ok": True,
        "exit_id": eid,
        "steps": steps,
        "connection": get_exit_connection(eid),
    }
