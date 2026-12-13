"""SPA: login/logout и раздача React index."""

from pathlib import Path

from fastapi import APIRouter, Form, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse

from app import auth

WEB_DIR = Path(__file__).resolve().parents[2] / "web"
WEB_STATIC = WEB_DIR / "assets"
UI_STATIC = WEB_DIR / "dist"

router = APIRouter(tags=["spa"])


def serve_react_or_404():
    """Отдать web/dist/index.html или 404."""
    path = UI_STATIC / "index.html"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="React UI not built")
    return FileResponse(path)


@router.get("/login", response_class=HTMLResponse)
async def login_page():
    return serve_react_or_404()


@router.post("/login")
async def login(request: Request, password: str = Form(...)):
    if not auth.verify_password(password):
        return RedirectResponse("/login?error=1", status_code=303)
    request.session["auth"] = True
    return RedirectResponse("/", status_code=303)


@router.get("/logout")
async def logout(request: Request):
    request.session.clear()
    return RedirectResponse("/login", status_code=303)


@router.get("/", response_class=HTMLResponse)
async def index(request: Request):
    if not request.session.get("auth"):
        return RedirectResponse("/login", status_code=303)
    return serve_react_or_404()


@router.get("/static/favicon.svg")
async def favicon():
    return FileResponse(WEB_STATIC / "favicon.svg", media_type="image/svg+xml")
