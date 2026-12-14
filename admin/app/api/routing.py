"""Маршруты: settings, журнал, ключи туннелей."""

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth

router = APIRouter(prefix="/api", tags=["routing"])


@router.get("/routing/settings")
async def get_routing_settings(
    light: bool = False,
    _: None = Depends(require_auth),
):
    return services.get_routing_settings(include_tunnels=not light)


@router.put("/routing/settings")
async def put_routing_settings(body: dict, _: None = Depends(require_auth)):
    return services.save_routing_settings(body)


@router.get("/routing/facets")
async def routing_facets(
    date: str | None = None,
    live: bool = False,
    _: None = Depends(require_auth),
):
    return services.routing_facets(date_str=date, live=live)


@router.get("/routing")
async def routing_log(
    date: str | None = None,
    route: str | None = None,
    routes: str | None = None,
    clients: str | None = None,
    types: str | None = None,
    source_vpn: str | None = None,
    source_real: str | None = None,
    q: str = "",
    offset: int = 0,
    limit: int = 100,
    live: bool = True,
    include_facets: bool = False,
    _: None = Depends(require_auth),
):
    return services.query_routing_events(
        date_str=date,
        route=route,
        routes=routes,
        clients=clients,
        types=types,
        source_vpn=source_vpn,
        source_real=source_real,
        q=q,
        offset=offset,
        limit=limit,
        live=live,
        include_facets=include_facets,
    )


@router.post("/routing/tunnels/generate-key")
async def routing_tunnel_generate_key(_: None = Depends(require_auth)):
    try:
        keys = services.generate_tunnel_keys()
    except RuntimeError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"ok": True, **keys}


@router.post("/routing/tunnels/generate-obfuscation")
async def routing_tunnel_generate_obfuscation(_: None = Depends(require_auth)):
    return {"ok": True, **services.generate_tunnel_obfuscation()}
