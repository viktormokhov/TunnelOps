"""Трафик: stats и live."""

from fastapi import APIRouter, Depends

from app import services
from app.api.deps import require_auth

router = APIRouter(prefix="/api", tags=["traffic"])


@router.get("/traffic")
async def api_traffic(_: None = Depends(require_auth)):
    return services.get_traffic_stats()


@router.get("/traffic/live")
async def api_traffic_live(_: None = Depends(require_auth)):
    return services.get_traffic_live()
