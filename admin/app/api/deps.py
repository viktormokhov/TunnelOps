"""Общие Depends для API."""

from fastapi import HTTPException, Request


def require_auth(request: Request) -> None:
    """Сессия: иначе 401."""
    if not request.session.get("auth"):
        raise HTTPException(status_code=401, detail="Unauthorized")
