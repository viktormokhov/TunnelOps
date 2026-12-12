"""Обзор: boot, stats, dashboard, route-test, system update."""

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth
from app.config.settings import settings
from app.i18n import t
from app.traffic import system_health as sh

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


@router.get("/system/changelog")
async def api_system_changelog(
    target: str = "",
    version: str = "",
    _: None = Depends(require_auth),
):
    """Текст релиза для модалки обновления (python/react/sing-box/adguard)."""
    result = sh.changelog_notes(target, version=version or None)
    if not result.get("ok"):
        raise HTTPException(400, result.get("error") or t("common.error"))
    return result


@router.post("/system/update")
async def api_system_update(body: dict[str, Any], _: None = Depends(require_auth)):
    """Обновить sing-box или AdGuard (host-скрипт; phase=all|pull|apply)."""
    target = str(body.get("target") or "").strip()
    version = str(body.get("version") or "").strip() or None
    phase = str(body.get("phase") or "all").strip() or "all"
    result = sh.update_component(target, version=version, phase=phase)
    if not result.get("ok"):
        raise HTTPException(400, result.get("error") or t("common.error"))
    return result
