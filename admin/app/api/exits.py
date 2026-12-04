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
