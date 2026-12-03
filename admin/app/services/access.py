"""Access policy and VPN protocol settings."""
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
        acl = subprocess.run(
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
        fwd = subprocess.run(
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
    if not existed or (not policy.get("lan_allow") and not policy.get("admin_ips")):
        live_cidr, live_allow = _probe_live_lan_allow()
        if live_allow or live_cidr:
            if live_cidr:
                policy["lan_cidr"] = live_cidr
            if live_allow and not policy.get("lan_allow"):
                policy["lan_allow"] = live_allow
            policy = ap.write_policy(_common.ADMIN_DIR, policy)
    return policy


def get_lan_access() -> dict:
    """LAN ACL from access_policy.json (source of truth)."""
    policy = get_access_policy()
    return {"cidr": policy.get("lan_cidr") or "", "allow": list(policy.get("lan_allow") or [])}


def _apply_access_policy(policy: dict | None = None) -> str:
    ensure_admin_files()
    data = ap.normalize_policy(policy or ap.read_policy(_common.ADMIN_DIR))
    ap.write_policy(_common.ADMIN_DIR, data)
    script = ap.build_apply_script(data, enable_lan=bool(settings.enable_lan_access))
    (_common.ADMIN_DIR / "access-policy.sh").write_text(script, encoding="utf-8")
    try:
        os.chmod(_common.ADMIN_DIR / "access-policy.sh", 0o700)
    except OSError:
        pass
    container = host_netns_container()
    if not _docker_running(container):
        return f"access-policy: skip (no container {container})"
    try:
        r = subprocess.run(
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
    policy = ap.write_policy(_common.ADMIN_DIR, merged)
    step = _apply_access_policy(policy)
    return {"ok": step.startswith("access-policy: OK"), "policy": policy, "steps": [step]}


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


def get_protocols() -> dict:
    ensure_admin_files()
    from app.clients import vless_reality_keys as vrs

    return {
        "protocols": pcfg.read_protocols(_common.ADMIN_DIR),
        "suggested_endpoint": suggested_client_endpoint(),
        "vless_public": vrs.public_meta(_common.ADMIN_DIR),
    }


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

