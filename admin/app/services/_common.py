"""Shared paths and list file helpers."""
from pathlib import Path

from app.clients import clients_config as cc
from app.config import paths
from app.protocols import protocols_config as pcfg
from app.routing import routing_config as rc

ADMIN_DIR = paths.ADMIN_DIR
GEO_FILE = paths.GEO_FILE
CONFIG_FILE = paths.CONFIG_FILE
GEO_HEADER = paths.GEO_HEADER

def ensure_admin_files() -> None:
    ADMIN_DIR.mkdir(parents=True, exist_ok=True)
    if not GEO_FILE.exists():
        example = ADMIN_DIR / "geo-blocked-domains.txt.example"
        if example.exists():
            GEO_FILE.write_text(example.read_text(encoding="utf-8"), encoding="utf-8")
    if not rc.routing_file(ADMIN_DIR).exists():
        rc.write_routing(ADMIN_DIR, rc.DEFAULT_ROUTING)
    if not cc.clients_file(ADMIN_DIR).exists():
        example = ADMIN_DIR / "clients.json.example"
        if example.exists():
            cc.clients_file(ADMIN_DIR).write_text(example.read_text(encoding="utf-8"), encoding="utf-8")
        else:
            cc.clients_file(ADMIN_DIR).write_text(
                '{"aliases": []}\n',
                encoding="utf-8",
            )
    proto_path = pcfg.protocols_path(ADMIN_DIR)
    if not proto_path.exists():
        pcfg.write_protocols(ADMIN_DIR, pcfg.default_protocols())

def read_lines(path: Path) -> list[str]:
    if not path.exists():
        return []
    items = []
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        if path == GEO_FILE and s.lower().startswith("||"):
            items.append(s.lower())
        else:
            items.append(s.lower() if path == GEO_FILE else s.lower().lstrip("."))
    return sorted(set(items))


def write_lines(path: Path, items: list[str], header: str = "") -> None:
    from .geo import normalize_geo_domain
    path.parent.mkdir(parents=True, exist_ok=True)
    body = header.rstrip() + "\n" if header else ""
    normalized: list[str] = []
    for raw in items:
        if not raw.strip():
            continue
        if path == GEO_FILE:
            line = normalize_geo_domain(raw)
            if line:
                normalized.append(line)
        else:
            normalized.append(raw.strip().lower().lstrip("."))
    for item in sorted(set(normalized)):
        body += f"{item}\n"
    path.write_text(body, encoding="utf-8")

