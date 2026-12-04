import json
from contextlib import asynccontextmanager
from pathlib import Path

import markupsafe
from fastapi import Depends, FastAPI, Form, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import Response

from app import auth
from app import services
from app.config.settings import settings
from app.config.paths import GEO_HEADER, LIST_HEADERS
from app.i18n import dict_for, get_lang, lang_from_cookie_header, reset_lang, set_lang, t

APP_DIR = Path(__file__).parent


@asynccontextmanager
async def lifespan(_app: FastAPI):
    services.ensure_admin_files()
    from app.protocols import protocol_jobs as pj
    from app.exits import exit_ddns as eddns
    from app.clients import vless_session_watch as vsw

    pj.recover_stale_jobs(services.ADMIN_DIR)
    eddns.start_watchdog(services.ADMIN_DIR)
    vsw.start_watchdog(services.ADMIN_DIR)
    try:
        yield
    finally:
        eddns.stop_watchdog()
        vsw.stop_watchdog()


class NoCacheStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        response: Response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = "no-cache, must-revalidate"
        return response


class LangMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        cookie = ""
        for key, value in scope.get("headers") or []:
            if key.lower() == b"cookie":
                cookie = value.decode("latin-1")
                break
        token = set_lang(lang_from_cookie_header(cookie))
        try:
            await self.app(scope, receive, send)
        finally:
            reset_lang(token)


def _tojson(value):
    raw = json.dumps(value, ensure_ascii=False)
    raw = raw.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return markupsafe.Markup(raw)


def _i18n_ctx(extra=None):
    lang = get_lang()
    ctx = {"lang": lang, "i18n": dict_for(lang)}
    if extra:
        ctx.update(extra)
    return ctx


app = FastAPI(title="TunnelOps", lifespan=lifespan)
app.add_middleware(SessionMiddleware, secret_key=settings.session_secret)
app.add_middleware(LangMiddleware)
app.mount("/static", NoCacheStaticFiles(directory=APP_DIR / "static"), name="static")
templates = Jinja2Templates(directory=str(APP_DIR / "templates"))
templates.env.filters["tojson"] = _tojson


def require_auth(request: Request):
    if not request.session.get("auth"):
        raise HTTPException(status_code=401, detail="Unauthorized")


def boot_payload() -> dict:
    """Поля index()-контекста, нужные React без Jinja (без словаря i18n)."""
    from app.protocols import protocols_config as pc

    ib = pc.inbound(Path(settings.sing_box_dir) / "admin", "amnezia")
    return {
        "enable_lan_access": bool(settings.enable_lan_access),
        "adguard_ui_url": settings.adguard_ui_url,
        "dns_primary": ib["dns_primary"],
        "dns_secondary": ib["dns_secondary"],
    }


def _react_index() -> Path | None:
    path = APP_DIR / "static" / "ui" / "index.html"
    return path if path.is_file() else None


def _serve_react_or_404():
    path = _react_index()
    if path is None:
        raise HTTPException(status_code=404, detail="React UI not built")
    return FileResponse(path)


@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request):
    return templates.TemplateResponse(request=request, name="login.html", context=_i18n_ctx({"error": None}))


@app.post("/login")
async def login(request: Request, password: str = Form(...)):
    if not auth.verify_password(password):
        return templates.TemplateResponse(
            request=request,
            name="login.html",
            context=_i18n_ctx({"error": t("login.bad_password")}),
            status_code=401,
        )
    request.session["auth"] = True
    return RedirectResponse("/", status_code=303)


@app.get("/logout")
async def logout(request: Request):
    request.session.clear()
    return RedirectResponse("/login", status_code=303)


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    if not request.session.get("auth"):
        return RedirectResponse("/login", status_code=303)
    # Jinja panel removed; ADMIN_UI=legacy is an alias for react.
    return _serve_react_or_404()


@app.get("/ui", response_class=HTMLResponse)
async def react_ui(request: Request):
    if not request.session.get("auth"):
        return RedirectResponse("/login", status_code=303)
    return _serve_react_or_404()


@app.get("/api/boot")
async def api_boot(_: None = Depends(require_auth)):
    return boot_payload()


@app.get("/api/stats")
async def api_stats(_: None = Depends(require_auth)):
    return services.stats()


@app.get("/api/dashboard")
async def api_dashboard(_: None = Depends(require_auth)):
    return services.get_dashboard()


@app.get("/api/route-test")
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


@app.get("/api/traffic")
async def api_traffic(_: None = Depends(require_auth)):
    return services.get_traffic_stats()


@app.get("/api/traffic/live")
async def api_traffic_live(_: None = Depends(require_auth)):
    return services.get_traffic_live()


@app.get("/api/lists/{name}")
async def get_list(name: str, _: None = Depends(require_auth)):
    if name != "geo":
        raise HTTPException(404)
    items = [services.geo_line_for_ui(i) for i in services.read_lines(services.GEO_FILE)]
    return {"items": items}


@app.put("/api/lists/{name}")
async def put_list(name: str, body: dict, _: None = Depends(require_auth)):
    if name != "geo":
        raise HTTPException(404)
    items = body.get("items", [])
    if not isinstance(items, list):
        raise HTTPException(400, t("err.items_list"))
    services.write_lines(services.GEO_FILE, items, LIST_HEADERS.get(name, GEO_HEADER))
    return {
        "ok": True,
        "count": len(services.read_lines(services.GEO_FILE)),
        "apply": services.apply_changes(),
    }


@app.get("/api/clients")
async def get_clients(_: None = Depends(require_auth)):
    return services.get_clients_settings()


@app.put("/api/clients")
async def put_clients(body: dict, _: None = Depends(require_auth)):
    return services.save_clients_settings(body)


@app.get("/api/clients/site-stats")
async def client_site_stats(
    period: str = "day",
    vpn_ip: str | None = None,
    limit: int = 10,
    _: None = Depends(require_auth),
):
    return services.get_client_site_stats(period=period, vpn_ip=vpn_ip, limit=limit)


@app.get("/api/clients/dest-history")
async def client_dest_history(
    vpn_ip: str | None = None,
    limit: int = 100,
    _: None = Depends(require_auth),
):
    return services.get_client_dest_history(vpn_ip=vpn_ip, limit=limit)


@app.post("/api/clients/{vpn_ip}/clear-stats")
async def clear_client_stats(vpn_ip: str, body: dict | None = None, _: None = Depends(require_auth)):
    scope = str((body or {}).get("scope", "all")).strip().lower() or "all"
    try:
        return services.clear_client_stats(vpn_ip, scope=scope)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc




@app.get("/api/route-presets")
async def api_route_presets(_: None = Depends(require_auth)):
    return services.list_route_presets()


@app.post("/api/clients/{vpn_ip}/route-suggest")
async def api_route_suggest(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    try:
        return services.suggest_client_route(vpn_ip, str((body or {}).get("seed", "")))
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/clients/{vpn_ip}/enabled")
async def set_client_enabled(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", True))
    try:
        return services.set_client_enabled(vpn_ip, enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/clients/{vpn_ip}/lan-access")
async def set_client_lan_access(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", False))
    try:
        return services.set_client_lan_access(vpn_ip, enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/clients/{vpn_ip}/admin-access")
async def set_client_admin_access(vpn_ip: str, body: dict, _: None = Depends(require_auth)):
    enabled = bool(body.get("enabled", False))
    try:
        return services.set_client_admin_access(vpn_ip, enabled)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/settings/access-policy")
async def get_access_policy(_: None = Depends(require_auth)):
    return {"policy": services.get_access_policy()}


@app.put("/api/settings/access-policy")
async def put_access_policy(body: dict, _: None = Depends(require_auth)):
    return services.save_access_policy(body)


@app.get("/api/settings/protocols")
async def get_protocols(_: None = Depends(require_auth)):
    return services.get_protocols()


@app.put("/api/settings/protocols")
async def put_protocols(body: dict, _: None = Depends(require_auth)):
    try:
        return services.save_protocols(body)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/settings/protocols/jobs/{job_id}")
async def get_protocol_job(job_id: str, _: None = Depends(require_auth)):
    try:
        return services.get_protocol_job(job_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=t("err.job_not_found")) from None


@app.post("/api/amnezia/clients")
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


@app.post("/api/amnezia/clients/config")
async def get_amnezia_client_config_post(body: dict, _: None = Depends(require_auth)):
    client_id = _amnezia_client_id(body)
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    return _amnezia_config_response(client_id)


@app.post("/api/amnezia/clients/reissue")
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


@app.post("/api/amnezia/clients/delete")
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


@app.get("/api/amnezia/clients/{client_id}/config")
async def get_amnezia_client_config(client_id: str, _: None = Depends(require_auth)):
    client_id = (client_id or "").strip()
    if not client_id:
        raise HTTPException(400, t("err.client_id_required"))
    return _amnezia_config_response(client_id)


@app.post("/api/amnezia/clients/{client_id}/reissue")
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


@app.delete("/api/amnezia/clients/{client_id}")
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


@app.get("/api/routing/settings")
async def get_routing_settings(
    light: bool = False,
    _: None = Depends(require_auth),
):
    return services.get_routing_settings(include_tunnels=not light)


@app.put("/api/routing/settings")
async def put_routing_settings(body: dict, _: None = Depends(require_auth)):
    return services.save_routing_settings(body)


@app.get("/api/routing/facets")
async def routing_facets(
    date: str | None = None,
    live: bool = False,
    _: None = Depends(require_auth),
):
    return services.routing_facets(date_str=date, live=live)


@app.get("/api/routing")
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


@app.post("/api/routing/tunnels/generate-key")
async def routing_tunnel_generate_key(_: None = Depends(require_auth)):
    try:
        keys = services.generate_tunnel_keys()
    except RuntimeError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"ok": True, **keys}


@app.post("/api/apply")
async def apply(_: None = Depends(require_auth)):
    return services.apply_changes()



@app.post("/api/geo/probe")
async def geo_probe(body: dict, _: None = Depends(require_auth)):
    return services.probe_domain_direct(str((body or {}).get("domain") or ""))

@app.post("/api/geo/add")
async def geo_add(body: dict, _: None = Depends(require_auth)):
    result = services.add_geo_domain(str((body or {}).get("domain") or ""), apply=bool((body or {}).get("apply", True)))
    if not result.get("ok"):
        err = result.get("error") or "bad_domain"
        if err == "bad_domain":
            err = t("err.bad_domain")
        raise HTTPException(400, err)
    return result



@app.get("/api/settings/llm")
async def get_llm_settings(_: None = Depends(require_auth)):
    return services.get_llm_settings()


@app.put("/api/settings/llm")
async def put_llm_settings(body: dict, _: None = Depends(require_auth)):
    return services.save_llm_settings(body)


@app.post("/api/settings/llm/test")
async def test_llm_settings(_: None = Depends(require_auth)):
    return services.test_llm_settings()


@app.post("/api/settings/password")
async def change_password(body: dict, _: None = Depends(require_auth)):
    return auth.change_password(
        str(body.get("current_password", "")),
        str(body.get("new_password", "")),
    )


@app.post("/api/settings/apply")
async def settings_apply(_: None = Depends(require_auth)):
    return services.apply_changes()


@app.get("/api/settings/backup")
async def settings_backup(_: None = Depends(require_auth)):
    from datetime import datetime, timezone

    payload = services.export_backup()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    return JSONResponse(
        payload,
        headers={"Content-Disposition": f'attachment; filename="tunnelops-backup-{stamp}.json"'},
    )


@app.post("/api/settings/restore")
async def settings_restore(body: dict, _: None = Depends(require_auth)):
    try:
        return services.import_backup(body)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc

@app.post("/api/exits/provision")
async def api_exits_provision(body: dict, _: None = Depends(require_auth)):
    try:
        return services.provision_exit(body or {})
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/exits/jobs/{job_id}")
async def api_exits_job(job_id: str, _: None = Depends(require_auth)):
    job = services.get_exit_job(job_id)
    if not job:
        raise HTTPException(404, t("err.job_not_found"))
    return job


@app.post("/api/exits/{exit_id}/delete")
async def api_exits_delete(exit_id: str, _: None = Depends(require_auth)):
    try:
        return services.delete_exit_server(exit_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/exits")
async def api_exits_list(_: None = Depends(require_auth)):
    return services.list_exits_overview()


@app.post("/api/exits/path-check")
async def api_exits_path_check(_: None = Depends(require_auth)):
    return services.path_check_exits(throughput=False)


@app.post("/api/exits/{exit_id}/path-check")
async def api_exit_path_check(
    exit_id: str,
    body: dict | None = None,
    _: None = Depends(require_auth),
):
    size_mb = (body or {}).get("size_mb", 5)
    return services.path_check_exit(exit_id, throughput=True, size_mb=size_mb)

