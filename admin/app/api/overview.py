"""Обзор: boot, stats, dashboard, route-test."""

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth
from app.config.settings import settings
from app.i18n import t

router = APIRouter(prefix="/api", tags=["overview"])


def boot_payload() -> dict:
    """Поля окружения для React SPA (без словаря i18n)."""
    from app.protocols import protocols_config as pc

    ib = pc.inbound(Path(settings.sing_box_dir) / "admin", "amnezia")
    return {
        "enable_lan_access": bool(settings.enable_lan_access),
        "adguard_ui_url": settings.adguard_ui_url,
        "dns_primary": ib["dns_primary"],
        "dns_secondary": ib["dns_secondary"],
    }


@router.get("/boot")
async def api_boot(_: None = Depends(require_auth)):
    return boot_payload()


@router.get("/stats")
async def api_stats(_: None = Depends(require_auth)):
    return services.stats()


@router.get("/dashboard")
async def api_dashboard(_: None = Depends(require_auth)):
    return services.get_dashboard()


@router.get("/route-test")
async def api_route_test(
    domain: str = "",
    vpn_ip: str | None = None,
    _: None = Depends(require_auth),
):
    if not domain.strip():
        raise HTTPException(400, t("err.domain_required"))
    result = services.test_route(domain, vpn_ip)
    if not result.get("ok"):
        raise HTTPException(400, result.get("error") or t("err.route_test_failed"))
    return result
