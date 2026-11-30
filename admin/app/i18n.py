"""UI strings shared with admin/app/static/i18n/{ru,en}.json.

Request language lives in a ContextVar. Set it from a pure ASGI middleware
(not BaseHTTPMiddleware) so background threads can copy_context() and keep it.
"""

from __future__ import annotations

import contextvars
import json
import re
from functools import lru_cache
from pathlib import Path

_DIR = Path(__file__).parent / "static" / "i18n"
_LANGS = ("ru", "en")
_VAR = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")
_lang: contextvars.ContextVar[str] = contextvars.ContextVar("ui_lang", default="ru")


@lru_cache(maxsize=4)
def _load(lang: str) -> dict:
    path = _DIR / f"{lang}.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise RuntimeError(f"i18n catalog {path} must be an object")
    return data


def dict_for(lang: str | None = None) -> dict:
    code = lang if lang in _LANGS else get_lang()
    return _load(code)


def set_lang(lang: str):
    code = lang if lang in _LANGS else "ru"
    return _lang.set(code)


def reset_lang(token) -> None:
    _lang.reset(token)


def get_lang() -> str:
    return _lang.get()


def lang_from_cookie_header(raw: str | None) -> str:
    if not raw:
        return "ru"
    for part in raw.split(";"):
        piece = part.strip()
        if not piece.startswith("lang="):
            continue
        value = piece.split("=", 1)[1].strip()
        if value in _LANGS:
            return value
    return "ru"


def _plural_form(n: int, lang: str) -> str:
    n = abs(int(n))
    if lang != "ru":
        return "one" if n == 1 else "other"
    mod10 = n % 10
    mod100 = n % 100
    if mod10 == 1 and mod100 != 11:
        return "one"
    if 2 <= mod10 <= 4 and not 12 <= mod100 <= 14:
        return "few"
    return "many"


def _interpolate(text: str, variables: dict) -> str:
    def repl(match: re.Match) -> str:
        key = match.group(1)
        if key in variables and variables[key] is not None:
            return str(variables[key])
        return match.group(0)

    return _VAR.sub(repl, text)


def _lookup(lang: str, key: str):
    val = _load(lang).get(key)
    if val is None and lang != "ru":
        val = _load("ru").get(key)
    return val


def t(key: str, **variables) -> str:
    lang = get_lang()
    val = _lookup(lang, key)
    if isinstance(val, dict):
        n = variables.get("n", variables.get("count", 0))
        try:
            n_int = int(n)
        except (TypeError, ValueError):
            n_int = 0
        form = _plural_form(n_int, lang)
        val = val.get(form) or val.get("other") or val.get("many") or val.get("one")
    if not isinstance(val, str):
        return key
    return _interpolate(val, variables)
