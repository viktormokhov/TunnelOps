"""Access policy and VPN protocol settings."""

from app.infra import dockerutil
import os
import re
import subprocess

from app.config.settings import settings
from app.i18n import t
from app.protocols import protocols_config as pcfg
from app.traffic import access_policy as ap

from . import _common
from ._common import ensure_admin_files
from .singbox_util import _docker_running, host_netns_container

def _probe_live_lan_allow() -> tuple[str, list[str]]:
    allow: list[str] = []
    cidr = ""
    container = host_netns_container()
    try:
        acl = dockerutil.run(
            ["docker", "exec", container, "iptables", "-S", "TO_LAN_ACL"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        for line in (acl.stdout or "").splitlines():
            if "-j ACCEPT" not in line or " -s " not in line:
                continue
            m = re.search(r"\s-s\s+(\d+\.\d+\.\d+\.\d+)(?:/\d+)?", line)
            if m and m.group(1) not in allow:
                allow.append(m.group(1))
        fwd = dockerutil.run(
            ["docker", "exec", container, "iptables", "-S", "FORWARD"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        for line in (fwd.stdout or "").splitlines():
            if "TO_LAN_ACL" not in line:
                continue
            m = re.search(r"\s-d\s+(\d+\.\d+\.\d+\.\d+/\d+)", line)
            if m:
                cidr = m.group(1)
                break
            m2 = re.search(r"\s-d\s+(\d+\.\d+\.\d+\.\d+/\d+)\s.*-j\s+DROP", line)
            if m2 and not cidr:
                cidr = m2.group(1)
    except (OSError, subprocess.TimeoutExpired):
        pass
    return cidr, allow


def get_access_policy() -> dict:
    ensure_admin_files()
    path = ap.policy_path(_common.ADMIN_DIR)
    existed = path.exists()
    policy = ap.read_policy(_common.ADMIN_DIR)
    has_lan = bool(policy.get("lans") or policy.get("lan_allow"))
    if not existed or (not has_lan and not policy.get("admin_ips")):
        live_cidr, live_allow = _probe_live_lan_allow()
        if live_allow or live_cidr:
            if not policy.get("lans"):
                policy["lans"] = [
                    {
                        "gateway": "",
                        "cidr": live_cidr or policy.get("lan_cidr") or settings.default_lan_cidr,
                        "allow": live_allow or list(policy.get("lan_allow") or []),
                    }
                ]
            policy = ap.write_policy(_common.ADMIN_DIR, policy)
    return policy


def get_lan_access() -> dict:
    """LAN ACL from access_policy.json (source of truth)."""
    return ap.lan_access_snapshot(get_access_policy())


def _sync_lan_gateway_allowed_ips(policy: dict) -> dict[str, str]:
    """Прописать LAN CIDR в AllowedIPs gateway-пиров. Вернуть gateway→iface."""
    from app.clients import amnezia_clients as ac
    from app.clients import wg_clients as wc

    wanted = ap.gateway_cidrs(policy)
    iface_by_gateway: dict[str, str] = {}
    if not settings.enable_lan_access:
        return iface_by_gateway

    # awg0 — выставить/снять LAN CIDR на AllowedIPs
    try:
        awg_conf = ac._read_file(ac.AWG_CONF)
    except Exception:
        awg_conf = ""
    if awg_conf:
        next_conf, changed = ap.apply_gateway_allowed_ips(awg_conf, wanted)
        if changed:
            try:
                ac._write_file(ac.AWG_CONF, next_conf)
                ac._syncconf()
            except Exception:
                pass
        for gw in wanted:
            if f"{gw}/32" in next_conf:
                iface_by_gateway[gw] = "awg0"

    # wg-plain — только gateway, которых нет на awg0
    try:
        wg_conf = wc._read_conf()
    except Exception:
        wg_conf = ""
    if wg_conf:
        wg_wanted = {gw: cidr for gw, cidr in wanted.items() if gw not in iface_by_gateway}
        # на wg-plain снимаем LAN и у чужих awg-gateway (wanted полный → /32 only для них)
        next_conf, changed = ap.apply_gateway_allowed_ips(wg_conf, wg_wanted)
        if changed:
            try:
                wc._write_conf(next_conf)
                wc._syncconf()
            except Exception:
                pass
        for gw in wg_wanted:
            if f"{gw}/32" in next_conf:
                iface_by_gateway[gw] = "wg-plain"

    for gw in wanted:
        iface_by_gateway.setdefault(gw, "wg-plain")
    return iface_by_gateway


def _apply_access_policy(policy: dict | None = None) -> str:
    ensure_admin_files()
    data = ap.normalize_policy(policy or ap.read_policy(_common.ADMIN_DIR))
    ap.write_policy(_common.ADMIN_DIR, data)
    iface_by_gateway: dict[str, str] = {}
    if settings.enable_lan_access:
        try:
            iface_by_gateway = _sync_lan_gateway_allowed_ips(data)
        except Exception as exc:
            return f"access-policy: gateway AllowedIPs failed: {exc}"
    script = ap.build_apply_script(
        data,
        enable_lan=bool(settings.enable_lan_access),
        iface_by_gateway=iface_by_gateway,
    )
    (_common.ADMIN_DIR / "access-policy.sh").write_text(script, encoding="utf-8")
    try:
        os.chmod(_common.ADMIN_DIR / "access-policy.sh", 0o700)
    except OSError:
        pass
    container = host_netns_container()
    if not _docker_running(container):
        return f"access-policy: skip (no container {container})"
    try:
        r = dockerutil.run(
            ["docker", "exec", "-i", container, "sh"],
            input=script,
            capture_output=True,
            text=True,
            timeout=60,
        )
        if r.returncode != 0:
            err = (r.stderr or r.stdout or "")[:240]
            return f"access-policy: {err}"
        tail = (r.stdout or "").strip().splitlines()
        msg = tail[-1] if tail else "ok"
        return f"access-policy: OK ({msg})"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"access-policy: {exc}"


def save_access_policy(body: dict) -> dict:
    ensure_admin_files()
    current = ap.read_policy(_common.ADMIN_DIR)
    keys = (
        "lans",
        "lan_cidr",
        "lan_allow",
        "admin_ips",
        "peer_isolation",
        "vpn_subnet",
        "admin_vip",
        "adguard_vip",
        "adguard_real",
    )
    merged = {k: body[k] if k in body else current.get(k) for k in keys}
    # Явный lan_cidr без lans — legacy upsert в одну запись
    if "lan_cidr" in body and "lans" not in body:
        cidr = str(body.get("lan_cidr") or "").strip()
        lans = list(current.get("lans") or [])
        if lans:
            lans[0] = {**lans[0], "cidr": cidr or lans[0].get("cidr")}
            merged["lans"] = lans
        elif cidr:
            merged["lans"] = [{"gateway": "", "cidr": cidr, "allow": list(current.get("lan_allow") or [])}]
    policy = ap.write_policy(_common.ADMIN_DIR, merged)
    step = _apply_access_policy(policy)
    return {"ok": step.startswith("access-policy: OK"), "policy": policy, "steps": [step]}


def set_gateway_lan(vpn_ip: str, cidr: str | None) -> dict:
    """Объявить/снять LAN за пиром."""
    if not settings.enable_lan_access:
        raise ValueError(t("err.lan_disabled"))
    ensure_admin_files()
    policy = ap.set_gateway_lan(_common.ADMIN_DIR, vpn_ip, cidr)
    step = _apply_access_policy(policy)
    steps = [step]
    try:
        from .apply import apply_changes

        applied = apply_changes()
        steps.append("sing-box: OK" if (applied or {}).get("ok") else f"sing-box: {applied}")
    except Exception as exc:  # noqa: BLE001
        steps.append(f"sing-box: {exc}")
    return {
        "ok": step.startswith("access-policy: OK"),
        "policy": policy,
        "lan_access": ap.lan_access_snapshot(policy),
        "steps": steps,
    }


def suggested_client_endpoint() -> str:
    """Public IPv4/hostname for client configs (Endpoint=). Soft — empty if unknown."""
    configured = (getattr(settings, "enter_public_ip", "") or "").strip()
    if configured:
        return configured
    try:
        from app.exits.exit_provision import enter_public_ip

        return enter_public_ip()
    except Exception:
        return ""


def list_host_listen_ports() -> list[dict]:
    """Occupied TCP/UDP listen ports on enter (vpn-core netns / host view)."""
    import re
    import subprocess

    from .singbox_util import host_netns_container

    cmd = (
        "ss -tulpnH 2>/dev/null || ss -tulpn 2>/dev/null || "
        "netstat -tulpn 2>/dev/null || true"
    )
    try:
        r = dockerutil.run(
            ["docker", "exec", host_netns_container(), "bash", "-lc", cmd],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    out = (r.stdout or "").strip()
    if not out:
        return []

    rows: list[dict] = []
    seen: set[tuple[str, int]] = set()
    # ss: tcp   LISTEN 0 4096 0.0.0.0:443 ... users:(("caddy",pid=..,fd=..))
    port_re = re.compile(r":(\d+)\s")
    proto_re = re.compile(r"^(tcp|udp)", re.I)
    users_re = re.compile(r'users:\(\("([^"]+)"')
    for line in out.splitlines():
        s = line.strip()
        if not s or s.lower().startswith("netid"):
            continue
        proto_m = proto_re.match(s)
        if not proto_m:
            continue
        proto = proto_m.group(1).lower()
        ports = [int(p) for p in port_re.findall(s) if p.isdigit()]
        if not ports:
            continue
        port = ports[-1]
        if not (1 <= port <= 65535):
            continue
        key = (proto, port)
        if key in seen:
            continue
        seen.add(key)
        proc_m = users_re.search(s)
        process = proc_m.group(1) if proc_m else ""
        # Drop anonymous high UDP/TCP sockets (ephemeral noise from peers).
        if not process and port >= 32768:
            continue
        rows.append({"proto": proto, "port": port, "process": process})
    rows.sort(key=lambda x: (x["port"], x["proto"]))
    return rows


def get_protocols() -> dict:
    ensure_admin_files()
    from app.clients import vless_reality_keys as vrs

    return {
        "protocols": pcfg.read_protocols(_common.ADMIN_DIR),
        "suggested_endpoint": suggested_client_endpoint(),
        "vless_public": vrs.public_meta(_common.ADMIN_DIR),
        "listen_ports": list_host_listen_ports(),
    }


def _assert_listen_port_available(
    *,
    port: int,
    transport: str,
    ignore_port: int | None = None,
) -> None:
    """Reject bind to a port already listening on enter (except current plugin port)."""
    try:
        port_i = int(port)
    except (TypeError, ValueError):
        return
    if not (1 <= port_i <= 65535):
        raise ValueError(t("proto.port_invalid", port=port))
    ignore = int(ignore_port) if ignore_port else None
    want = str(transport or "").lower()
    for row in list_host_listen_ports():
        try:
            busy = int(row.get("port") or 0)
        except (TypeError, ValueError):
            continue
        if busy != port_i:
            continue
        if ignore is not None and busy == ignore:
            continue
        proto = str(row.get("proto") or "").lower()
        if want and proto and proto != want:
            continue
        who = str(row.get("process") or "").strip()
        detail = f"{proto.upper()}/{busy}" + (f" ({who})" if who else "")
        raise ValueError(t("proto.port_busy", port=port_i, detail=detail))


def save_protocols(body: dict) -> dict:
    """Persist protocol plugins; Amnezia host apply runs as a background job (UI polls)."""
    ensure_admin_files()
    before = pcfg.read_protocols(_common.ADMIN_DIR)
    patch = body if isinstance(body, dict) else {}
    # WG clients still docker-exec into amnezia-awg2 — refuse WG-on without AWG.
    preview = {**before}
    for key in ("amnezia", "wireguard", "vless_reality"):
        if key in patch and isinstance(patch.get(key), dict):
            left = preview.get(key) if isinstance(preview.get(key), dict) else {}
            preview[key] = {**left, **patch[key]}
    preview = pcfg.normalize_protocols(preview)
    wg_on = bool((preview.get("wireguard") or {}).get("enabled"))
    awg_on = bool((preview.get("amnezia") or {}).get("enabled"))
    if wg_on and not awg_on:
        raise ValueError(t("proto.enable_awg_first"))
    transport_by_key = {
        "amnezia": "udp",
        "wireguard": "udp",
        "vless_reality": "tcp",
    }
    for key, transport in transport_by_key.items():
        if key not in patch:
            continue
        nxt = preview.get(key) or {}
        if not nxt.get("enabled"):
            continue
        prev = before.get(key) if isinstance(before.get(key), dict) else {}
        ignore = None
        if prev.get("enabled") and prev.get("listen_port"):
            try:
                ignore = int(prev.get("listen_port"))
            except (TypeError, ValueError):
                ignore = None
        _assert_listen_port_available(
            port=int(nxt.get("listen_port") or 0),
            transport=transport,
            ignore_port=ignore,
        )
    protocols = pcfg.write_protocols(_common.ADMIN_DIR, patch)
    steps = [t("proto.saved")]
    amnezia_touched = "amnezia" in patch or before.get("amnezia") != protocols.get("amnezia")
    vless_touched = (
        "vless_reality" in patch
        or before.get("vless_reality") != protocols.get("vless_reality")
    )
    job_id = None
    if amnezia_touched:
        from app.protocols import apply_host
        from app.protocols import protocol_jobs as pj

        amnezia = protocols.get("amnezia") or {}
        action = "enable" if amnezia.get("enabled") else "disable"
        if amnezia.get("enabled"):
            steps.append(t("proto.enabling_awg"))
        else:
            steps.append(t("proto.disabling_awg"))
        job = pj.create_job(_common.ADMIN_DIR, protocol="amnezia", action=action)
        job_id = job["id"]
        for line in steps:
            pj.append_line(_common.ADMIN_DIR, job_id, line)

        def _worker() -> None:
            try:
                apply_lines = apply_host.apply_amnezia_steps(
                    amnezia,
                    on_line=lambda ln: pj.append_line(_common.ADMIN_DIR, job_id, ln),
                )
                failed = any("FAIL" in s for s in apply_lines) or any(
                    "ERROR:" in s for s in apply_lines
                )
                pj.finish(_common.ADMIN_DIR, job_id, ok=not failed)
            except Exception as exc:  # noqa: BLE001
                pj.append_line(_common.ADMIN_DIR, job_id, f"FAIL ({exc})")
                pj.finish(_common.ADMIN_DIR, job_id, ok=False, error=str(exc))

        pj.run_in_background(_worker)
        return {
            "ok": True,
            "protocols": protocols,
            "steps": steps,
            "job_id": job_id,
            "async": True,
        }
    if vless_touched:
        from app.clients import vless_reality_keys as vrs
        from app.protocols import apply_host
        from app.protocols import protocol_jobs as pj
        from .apply import apply_changes

        vless = protocols.get("vless_reality") or {}
        if vless.get("enabled"):
            sec = vrs.ensure_secrets(
                _common.ADMIN_DIR,
                short_id=str(vless.get("short_id") or "") or None,
            )
            if str(vless.get("short_id") or "") != sec.get("short_id"):
                protocols = pcfg.write_protocols(
                    _common.ADMIN_DIR,
                    {"vless_reality": {**vless, "short_id": sec["short_id"]}},
                )
                vless = protocols.get("vless_reality") or {}
            steps.append(t("proto.enabling_vless"))
            action = "enable"
        else:
            steps.append(t("proto.disabling_vless"))
            action = "disable"
        job = pj.create_job(_common.ADMIN_DIR, protocol="vless_reality", action=action)
        job_id = job["id"]
        for line in steps:
            pj.append_line(_common.ADMIN_DIR, job_id, line)

        def _vless_worker() -> None:
            try:
                apply_lines = apply_host.apply_vless_steps(
                    vless,
                    on_line=lambda ln: pj.append_line(_common.ADMIN_DIR, job_id, ln),
                )
                failed = any("FAIL" in s for s in apply_lines) or any(
                    "ERROR:" in s for s in apply_lines
                )
                if not failed:
                    pj.append_line(_common.ADMIN_DIR, job_id, t("proto.applying_singbox"))
                    apply_changes()
                    pj.append_line(_common.ADMIN_DIR, job_id, "apply_changes: OK")
                pj.finish(_common.ADMIN_DIR, job_id, ok=not failed)
            except Exception as exc:  # noqa: BLE001
                pj.append_line(_common.ADMIN_DIR, job_id, f"FAIL ({exc})")
                pj.finish(_common.ADMIN_DIR, job_id, ok=False, error=str(exc))

        pj.run_in_background(_vless_worker)
        return {
            "ok": True,
            "protocols": protocols,
            "steps": steps,
            "job_id": job_id,
            "async": True,
            "vless_public": vrs.public_meta(_common.ADMIN_DIR),
        }
    return {"ok": True, "protocols": protocols, "steps": steps, "job_id": None}


def get_protocol_job(job_id: str) -> dict:
    from app.protocols import protocol_jobs as pj

    ensure_admin_files()
    return pj.get_job(_common.ADMIN_DIR, job_id)

