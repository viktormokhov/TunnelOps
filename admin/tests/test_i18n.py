"""Catalog parity and leftover user-facing Russian."""
import ast
import json
import re
from pathlib import Path

from app.i18n import _interpolate, get_lang, lang_from_cookie_header, reset_lang, set_lang, t

APP = Path(__file__).resolve().parents[1] / "app"
WEB = Path(__file__).resolve().parents[1] / "web"
CYR = re.compile(r"[А-Яа-яЁё]")
VAR = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")
# Written into domain list files. Not UI copy.
PY_CYR_OK = {
    "# Гео-блокировки: гнать через exit",
    "# Гео-блокировки: недоступно из РФ без VPN",
}


def _catalogs():
    ru = json.loads((WEB / "assets" / "i18n" / "ru.json").read_text(encoding="utf-8"))
    en = json.loads((WEB / "assets" / "i18n" / "en.json").read_text(encoding="utf-8"))
    return ru, en


def test_catalogs_share_keys_and_placeholders():
    ru, en = _catalogs()
    assert set(ru) == set(en)
    for key in ru:
        rv, ev = ru[key], en[key]
        if isinstance(rv, dict) or isinstance(ev, dict):
            assert isinstance(rv, dict) and isinstance(ev, dict)
            assert {"one", "few", "many"} <= set(rv)
            assert {"one", "other"} <= set(ev)
            assert VAR.findall(rv["one"]) == VAR.findall(ev["one"])
            continue
        assert isinstance(rv, str) and isinstance(ev, str)
        assert VAR.findall(rv) == VAR.findall(ev)


def test_cookie_lang_and_plural():
    assert lang_from_cookie_header(None) == "ru"
    assert lang_from_cookie_header("") == "ru"
    assert lang_from_cookie_header("session=abc; lang=en") == "en"
    assert lang_from_cookie_header("lang=de") == "ru"
    token = set_lang("ru")
    try:
        assert get_lang() == "ru"
        assert t("plural.domains", n=1) == "1 домен"
        assert t("plural.domains", n=2) == "2 домена"
        assert t("plural.domains", n=5) == "5 доменов"
        assert t("plural.domains", n=11) == "11 доменов"
        assert t("plural.domains", n=21) == "21 домен"
        assert t("err.exit_exists", exit_id="edge") == "Выход edge уже существует"
    finally:
        reset_lang(token)
    token = set_lang("en")
    try:
        assert t("plural.domains", n=1) == "1 domain"
        assert t("plural.domains", n=11) == "11 domains"
        assert t("err.exit_exists", exit_id="edge") == "Exit edge already exists"
    finally:
        reset_lang(token)
    assert get_lang() == "ru"


def test_interpolate_keeps_json_braces():
    sample = 'JSON {"type":"geo-blocked-domains","domains":[]} for {name}'
    assert _interpolate(sample, {"name": "list"}) == (
        'JSON {"type":"geo-blocked-domains","domains":[]} for list'
    )
    assert _interpolate("keep {unknown}", {}) == "keep {unknown}"
    body = t("help.geo_body")
    assert "geo-blocked-domains" in body
    assert '{"type":"geo-blocked-domains"' in body


def test_no_app_static_or_templates_dir():
    assert not (APP / "static").exists()
    assert not (APP / "templates").exists()


def _py_string_literals(path: Path):
    class SkipDocs(ast.NodeVisitor):
        def __init__(self):
            self.found = []

        def _body(self, body):
            start = 0
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                start = 1
            for stmt in body[start:]:
                self.visit(stmt)

        def visit_Module(self, node):
            self._body(node.body)

        def visit_FunctionDef(self, node):
            self._body(node.body)

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_ClassDef(self, node):
            self._body(node.body)

        def visit_Constant(self, node):
            if isinstance(node.value, str) and CYR.search(node.value):
                self.found.append(node.value)

    tree = ast.parse(path.read_text(encoding="utf-8"))
    visitor = SkipDocs()
    visitor.visit(tree)
    return visitor.found


def test_python_ui_strings_are_not_hardcoded_russian():
    hits = []
    for path in sorted(APP.rglob("*.py")):
        if "__pycache__" in path.parts:
            continue
        for text in _py_string_literals(path):
            if text in PY_CYR_OK:
                continue
            hits.append(f"{path.relative_to(APP)}: {text[:120]!r}")
    assert hits == []
