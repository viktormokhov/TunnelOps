"""Admin backup export/import."""
from app import backup as bk
from app.clients import clients_config as cc
from app.clients import clients_live as cl
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc

from . import _common
from ._common import ensure_admin_files

def export_backup() -> dict:
    ensure_admin_files()
    return bk.build_backup()


def import_backup(body: dict) -> dict:
    ensure_admin_files()
    restored = bk.restore_files(body)
    cl._amnezia_cache_at = 0.0
    cl._amnezia_cache.clear()
    routing = rc.read_routing(_common.ADMIN_DIR)
    tunnel_steps = et.sync_custom_tunnels(
        routing.get("custom_exits", []),
        previous_exits=[],
        restart_container=False,
        admin_dir=_common.ADMIN_DIR,
    )
    from .apply import apply_changes

    apply_result = apply_changes()
    restored["steps"] = (restored.get("steps") or []) + tunnel_steps + (apply_result.get("steps") or [])
    restored["apply"] = apply_result
    return restored

