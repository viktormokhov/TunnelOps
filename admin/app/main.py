"""Точка входа FastAPI: lifespan, middleware, static, роутеры."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import Response

from app import services
from app.api import include_routers
from app.api.spa import UI_STATIC, WEB_STATIC
from app.config.settings import settings
from app.i18n import lang_from_cookie_header, reset_lang, set_lang

# Совместимость тестов / внешних импортов
from app.api.overview import boot_payload  # noqa: F401


@asynccontextmanager
async def lifespan(_app: FastAPI):
    services.ensure_admin_files()
    from app.protocols import protocol_jobs as pj
    from app.exits import exit_ddns as eddns
    from app.exits import exit_failover as efo
    from app.clients import vless_session_watch as vsw

    from app.telegram import bot_worker as tgbot

    pj.recover_stale_jobs(services.ADMIN_DIR)
    eddns.start_watchdog(services.ADMIN_DIR)
    efo.start_watchdog(services.ADMIN_DIR)
    vsw.start_watchdog(services.ADMIN_DIR)
    tgbot.start_watchdog(services.ADMIN_DIR)
    try:
        yield
    finally:
        eddns.stop_watchdog()
        efo.stop_watchdog()
        vsw.stop_watchdog()
        tgbot.stop_watchdog()


class NoCacheStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        response: Response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = "no-cache, must-revalidate"
        return response


class CachedUiStaticFiles(StaticFiles):
    """Хешированные бандлы Vite — долгий immutable cache."""

    async def get_response(self, path: str, scope):
        response: Response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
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


app = FastAPI(title="TunnelOps", lifespan=lifespan)
app.add_middleware(SessionMiddleware, secret_key=settings.session_secret)
app.add_middleware(LangMiddleware)

UI_STATIC.mkdir(parents=True, exist_ok=True)
app.mount("/static/ui", CachedUiStaticFiles(directory=str(UI_STATIC), check_dir=False), name="ui")
app.mount("/static/css", NoCacheStaticFiles(directory=str(WEB_STATIC / "css")), name="css")
app.mount("/static/i18n", NoCacheStaticFiles(directory=str(WEB_STATIC / "i18n")), name="i18n")

include_routers(app)
