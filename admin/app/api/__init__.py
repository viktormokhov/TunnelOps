"""HTTP-роутеры FastAPI (разнос из main)."""

from fastapi import FastAPI


def include_routers(app: FastAPI) -> None:
    """Подключить все API/SPA роутеры."""
    from app.api import (
        clients,
        exits,
        firewall,
        geo,
        geomap,
        overview,
        routing,
        settings_routes,
        spa,
        traffic,
    )

    app.include_router(spa.router)
    app.include_router(overview.router)
    app.include_router(traffic.router)
    app.include_router(geo.router)
    app.include_router(geomap.router)
    app.include_router(clients.router)
    app.include_router(routing.router)
    app.include_router(settings_routes.router)
    app.include_router(exits.router)
    app.include_router(firewall.router)
