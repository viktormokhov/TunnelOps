"""Exit-ноды: provision, jobs, path-check."""

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth
from app.i18n import t

router = APIRouter(prefix="/api", tags=["exits"])


@router.post("/exits/provision")
async def api_exits_provision(body: dict, _: None = Depends(require_auth)):
    try:
        return services.provision_exit(body or {})
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/exits/jobs/{job_id}")
async def api_exits_job(job_id: str, _: None = Depends(require_auth)):
    job = services.get_exit_job(job_id)
    if not job:
        raise HTTPException(404, t("err.job_not_found"))
    return job


@router.post("/exits/{exit_id}/delete")
async def api_exits_delete(exit_id: str, _: None = Depends(require_auth)):
    try:
        return services.delete_exit_server(exit_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/exits")
async def api_exits_list(_: None = Depends(require_auth)):
    return services.list_exits_overview()


@router.post("/exits/path-check")
async def api_exits_path_check(_: None = Depends(require_auth)):
    return services.path_check_exits(throughput=False)


@router.post("/exits/{exit_id}/path-check")
async def api_exit_path_check(
    exit_id: str,
    body: dict | None = None,
    _: None = Depends(require_auth),
):
    size_mb = (body or {}).get("size_mb", 5)
    return services.path_check_exit(exit_id, throughput=True, size_mb=size_mb)


@router.get("/exits/{exit_id}/host-health")
async def api_exit_host_health(
    exit_id: str,
    force: int = 0,
    _: None = Depends(require_auth),
):
    """OS/kernel/apt/docker на exit (отдельный SSH; кэш на enter)."""
    result = services.exit_host_health(exit_id, force=bool(force))
    if not (exit_id or "").strip():
        raise HTTPException(400, "exit_id required")
    return result


@router.get("/exits/{exit_id}/connection")
async def api_exit_connection_get(exit_id: str, _: None = Depends(require_auth)):
    """Маскированные ключи туннеля и SSH для формы."""
    try:
        return services.get_exit_connection(exit_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.put("/exits/{exit_id}/connection")
async def api_exit_connection_put(
    exit_id: str,
    body: dict,
    _: None = Depends(require_auth),
):
    """Сохранить ключи AWG-туннеля и/или SSH access."""
    try:
        return services.update_exit_connection(exit_id, body or {})
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
