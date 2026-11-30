"""Catalog parity and leftover user-facing Russian."""
import ast
import json
import re
from html.parser import HTMLParser
from pathlib import Path

from app.i18n import _interpolate, get_lang, lang_from_cookie_header, reset_lang, set_lang, t

APP = Path(__file__).resolve().parents[1] / "app"
CYR = re.compile(r"[А-Яа-яЁё]")
VAR = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}")
# Job-log match tokens. Old Russian lines stay recognizable in both UI languages.
JS_CYR_OK = {
    "прервано (админка перезапущена)",
    "FAIL (прервано — админка перезапущена)",
}
# Written into domain list files. Not UI copy.
PY_CYR_OK = {
    "# Гео-блокировки: гнать через exit",
    "# Гео-блокировки: недоступно из РФ без VPN",
}
VOID = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
}


def _catalogs():
    ru = json.loads((APP / "static" / "i18n" / "ru.json").read_text(encoding="utf-8"))
    en = json.loads((APP / "static" / "i18n" / "en.json").read_text(encoding="utf-8"))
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


class _HtmlScan(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.hits = []

    def handle_starttag(self, tag, attrs):
        self._attrs(tag, attrs)
        if tag.lower() not in VOID:
            self.stack.append(self._frame(tag, attrs))

    def handle_startendtag(self, tag, attrs):
        self._attrs(tag, attrs)

    def handle_endtag(self, tag):
        want = tag.lower()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i]["tag"] == want:
                del self.stack[i:]
                return

    def handle_data(self, data):
        if not CYR.search(data) or not data.strip():
            return
        parent = self.stack[-1] if self.stack else None
        if parent and (parent["text"] or parent["html"]):
            return
        if any(frame["html"] for frame in self.stack):
            return
        snippet = " ".join(data.split())[:120]
        where = parent["tag"] if parent else "?"
        self.hits.append(f"text <{where}>: {snippet}")

    def _frame(self, tag, attrs):
        keys = {k.lower() for k, _v in attrs}
        return {"tag": tag.lower(), "text": "data-i18n" in keys, "html": "data-i18n-html" in keys}

    def _attrs(self, tag, attrs):
        keys = {k.lower() for k, _v in attrs}
        need = {
            "placeholder": "data-i18n-placeholder",
            "title": "data-i18n-title",
            "aria-label": "data-i18n-aria",
            "alt": "data-i18n-aria",
            "label": "data-i18n-label",
        }
        for name, value in attrs:
            if not value or not CYR.search(value):
                continue
            cover = need.get(name.lower())
            if cover and cover in keys:
                continue
            if "data-i18n-html" in keys or "data-i18n" in keys:
                continue
            self.hits.append(f"attr <{tag}> {name}={value[:80]!r}")


def _html_text(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"\{#.*?#\}", "", text, flags=re.S)
    text = re.sub(r"\{%.*?%\}", "", text, flags=re.S)
    text = re.sub(r"\{\{.*?\}\}", "", text, flags=re.S)
    return text


def test_templates_have_no_unkeyed_russian():
    hits = []
    for path in sorted((APP / "templates").glob("*.html")):
        parser = _HtmlScan()
        parser.feed(_html_text(path))
        hits.extend(f"{path.name}: {hit}" for hit in parser.hits)
    assert hits == []


def _js_string_literals(src: str):
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            i = src.find("\n", i)
            i = n if i < 0 else i
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            end = src.find("*/", i + 2)
            i = n if end < 0 else end + 2
            continue
        if c in "'\"`":
            q = c
            j = i + 1
            buf = []
            while j < n:
                ch = src[j]
                if ch == "\\":
                    buf.append(src[j:j + 2])
                    j += 2
                    continue
                if ch == q:
                    break
                if q == "`" and ch == "$" and j + 1 < n and src[j + 1] == "{":
                    buf.append("${}")
                    j += 2
                    depth = 1
                    while j < n and depth:
                        if src[j] == "{":
                            depth += 1
                        elif src[j] == "}":
                            depth -= 1
                        j += 1
                    continue
                buf.append(ch)
                j += 1
            yield "".join(buf)
            i = j + 1
            continue
        i += 1


def test_js_cyrillic_is_only_legacy_match_tokens():
    hits = []
    for path in sorted((APP / "static").glob("*.js")):
        if path.name == "i18n.js":
            continue
        for lit in _js_string_literals(path.read_text(encoding="utf-8")):
            if CYR.search(lit) and lit not in JS_CYR_OK:
                hits.append(f"{path.name}: {lit[:120]!r}")
    assert hits == []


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
