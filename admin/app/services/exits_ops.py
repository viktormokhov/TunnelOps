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
