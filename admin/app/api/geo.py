"""Списки geo и probe/add."""

from fastapi import APIRouter, Depends, HTTPException

from app import services
from app.api.deps import require_auth
from app.config.paths import GEO_HEADER, LIST_HEADERS
from app.i18n import t

router = APIRouter(prefix="/api", tags=["geo"])


@router.get("/lists/{name}")
async def get_list(name: str, _: None = Depends(require_auth)):
    if name != "geo":
        raise HTTPException(404)
    items = [services.geo_line_for_ui(i) for i in services.read_lines(services.GEO_FILE)]
    return {"items": items}


@router.put("/lists/{name}")
async def put_list(name: str, body: dict, _: None = Depends(require_auth)):
    if name != "geo":
        raise HTTPException(404)
    items = body.get("items", [])
    if not isinstance(items, list):
        raise HTTPException(400, t("err.items_list"))
    services.write_lines(services.GEO_FILE, items, LIST_HEADERS.get(name, GEO_HEADER))
    out: dict = {
        "ok": True,
        "count": len(services.read_lines(services.GEO_FILE)),
    }
    # apply=false — запись списка без reload (UI делает один apply через routing).
    if bool((body or {}).get("apply", True)):
        out["apply"] = services.apply_changes(probe_health=False)
    return out


@router.post("/geo/probe")
async def geo_probe(body: dict, _: None = Depends(require_auth)):
    return services.probe_domain_direct(str((body or {}).get("domain") or ""))


@router.post("/geo/add")
async def geo_add(body: dict, _: None = Depends(require_auth)):
    result = services.add_geo_domain(
        str((body or {}).get("domain") or ""),
        apply=bool((body or {}).get("apply", True)),
    )
    if not result.get("ok"):
        err = result.get("error") or "bad_domain"
        if err == "bad_domain":
            err = t("err.bad_domain")
        raise HTTPException(400, err)
    return result
