"""Клиенты VPN и Amnezia/WG/VLESS CRUD."""

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth
from app.i18n import t

router = APIRouter(prefix="/api", tags=["clients"])


@router.get("/clients")
async def get_clients(_: None = Depends(require_auth)):
    return services.get_clients_settings()


@router.put("/clients")
async def put_clients(body: dict, _: None = Depends(require_auth)):
    return services.save_clients_settings(body)


@router.get("/clients/site-stats")
async def client_site_stats(
    period: str = "day",
    vpn_ip: str | None = None,
    limit: int = 10,
    _: None = Depends(require_auth),
):
    return services.get_client_site_stats(period=period, vpn_ip=vpn_ip, limit=limit)


@router.get("/clients/dest-history")
async def client_dest_history(
    vpn_ip: str | None = None,
    limit: int = 100,
    _: None = Depends(require_auth),
):
    return services.get_client_dest_history(vpn_ip=vpn_ip, limit=limit)


@router.post("/clients/{vpn_ip}/clear-stats")
async def clear_client_stats(
    vpn_ip: str,
    body: dict | None = None,
    _: None = Depends(require_auth),
):
    scope = str((body or {}).get("scope", "all")).strip().lower() or "all"
    try:
        return services.clear_client_stats(vpn_ip, scope=scope)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/route-presets")
async def api_route_presets(_: None = Depends(require_auth)):
    return services.list_route_presets()


@router.post("/clients/{vpn_ip}/route-suggest")
async def api_route_suggest(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    try:
        return services.suggest_client_route(vpn_ip, str((body or {}).get("seed", "")))
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/clients/{vpn_ip}/enabled")
async def set_client_enabled(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", True))
    try:
        return services.set_client_enabled(vpn_ip, enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/clients/{vpn_ip}/lan-access")
async def set_client_lan_access(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", False))
    gateway = str(body.get("gateway") or "").strip() or None
    try:
        return services.set_client_lan_access(vpn_ip, enabled, gateway=gateway)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.put("/clients/{vpn_ip}/lan-gateway")
async def set_client_lan_gateway(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    """Объявить/снять локальную сеть за этим пиром (CIDR)."""
    cidr = body.get("cidr")
    cidr_s = None if cidr is None else str(cidr).strip()
    try:
        return services.set_gateway_lan(vpn_ip, cidr_s or None)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/clients/{vpn_ip}/admin-access")
async def set_client_admin_access(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", False))
    try:
        return services.set_client_admin_access(vpn_ip, enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/amnezia/clients")
async def create_amnezia_client(body: dict, _: None = Depends(require_auth)):
    name = str(body.get("name", "")).strip()
    if not name:
        raise HTTPException(400, t("err.name_required"))
    tunnel_type = str(body.get("tunnel_type", body.get("type", "amnezia"))).strip()
    allow_share = bool(body.get("allow_share"))
    try:
        return services.create_vpn_client(
            name,
            tunnel_type=tunnel_type,
            allow_share=allow_share,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc


def _amnezia_client_id(body: dict | None, *, fallback: str = "") -> str:
    if isinstance(body, dict):
        raw = str(body.get("client_id", "")).strip()
        if raw:
            return raw
    return (fallback or "").strip()


def _amnezia_config_response(client_id: str):
    try:
        return services.get_amnezia_client_config(client_id)
    except LookupError as exc:
        if str(exc) == "no_stored_key":
            return {
                "ok": False,
                "error": "no_stored_key",
                "message": t("err.key_missing"),
            }
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc


@router.post("/amnezia/clients/config")
async def get_amnezia_client_config_post(body: dict, _: None = Depends(require_auth)):
    client_id = _amnezia_client_id(body)
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    return _amnezia_config_response(client_id)


@router.post("/amnezia/clients/reissue")
async def reissue_amnezia_client_post(body: dict, _: None = Depends(require_auth)):
    client_id = _amnezia_client_id(body)
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    try:
        return services.reissue_amnezia_client(client_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc


@router.post("/amnezia/clients/delete")
async def delete_amnezia_client_post(body: dict, _: None = Depends(require_auth)):
    client_id = _amnezia_client_id(body)
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    try:
        return services.delete_amnezia_client(client_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc


@router.get("/amnezia/clients/{client_id}/config")
async def get_amnezia_client_config(client_id: str, _: None = Depends(require_auth)):
    client_id = (client_id or "").strip()
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    return _amnezia_config_response(client_id)


@router.post("/amnezia/clients/{client_id}/reissue")
async def reissue_amnezia_client(client_id: str, _: None = Depends(require_auth)):
    client_id = (client_id or "").strip()
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    try:
        return services.reissue_amnezia_client(client_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc


@router.delete("/amnezia/clients/{client_id}")
async def delete_amnezia_client(client_id: str, _: None = Depends(require_auth)):
    client_id = (client_id or "").strip()
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    try:
        return services.delete_amnezia_client(client_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc
