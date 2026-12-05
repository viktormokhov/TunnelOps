"""Monitoring Geo Map API."""

from fastapi import APIRouter, Depends

from app.api.deps import require_auth
from app.traffic import geomap as gm

router = APIRouter(prefix="/api", tags=["geomap"])


@router.get("/geomap")
async def api_geomap(_: None = Depends(require_auth)):
    """Узлы enter/exit/clients с координатами и рёбрами."""
    return gm.collect_geomap()
