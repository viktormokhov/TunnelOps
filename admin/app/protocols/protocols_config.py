"""Persist protocol plugin settings under sing-box/admin/protocols.json."""

import json
import os
from pathlib import Path
from typing import Any

from app.config import paths
from app.config.settings import settings

DEFAULT_AMNEZIA_PORT = 997
DEFAULT_WG_PORT = 51820
DEFAULT_VLESS_PORT = 443


def protocols_path(admin_dir: Path) -> Path:
    return admin_dir / paths.PROTOCOLS_FILE


def _port(raw: Any, default: int) -> int:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return default
    if 1 <= value <= 65535:
        return value
    return default


def _str(raw: Any) -> str:
    return str(raw or "").strip()


def default_protocols() -> dict[str, Any]:
    # Seed DNS only; endpoint/port filled in UI when enabling the plugin.
    dns1 = (getattr(settings, "adguard_vip", None) or "1.1.1.1").strip()
    dns2 = "1.1.1.1"
    return {
        "amnezia": {
            "enabled": False,
            "listen_port": DEFAULT_AMNEZIA_PORT,
            "endpoint_host": "",
            "dns_primary": dns1,
            "dns_secondary": dns2,
        },
        "wireguard": {
            "enabled": False,
            "listen_port": DEFAULT_WG_PORT,
            "endpoint_host": "",
            "dns_primary": dns1,
            "dns_secondary": dns2,
        },
        "vless_reality": {
            "enabled": False,
            "listen_port": DEFAULT_VLESS_PORT,
            "endpoint_host": "",
            "server_name": "www.cloudflare.com",
            "dest": "www.cloudflare.com:443",
            "short_id": "",
        },
    }


def inbound(admin_dir: Path, key: str = "amnezia") -> dict[str, Any]:
    """Client-facing endpoint/DNS/port from protocols.json (UI is source of truth)."""
    block = read_protocols(admin_dir).get(key) or {}
    if key == "amnezia":
        default_port = DEFAULT_AMNEZIA_PORT
    elif key == "vless_reality":
        default_port = DEFAULT_VLESS_PORT
    else:
        default_port = DEFAULT_WG_PORT
    dns1 = _str(block.get("dns_primary")) or (getattr(settings, "adguard_vip", None) or "1.1.1.1")
    dns2 = _str(block.get("dns_secondary")) or "1.1.1.1"
    out = {
        "endpoint_host": _str(block.get("endpoint_host")),
        "listen_port": _port(block.get("listen_port"), default_port),
        "dns_primary": dns1,
        "dns_secondary": dns2,
        "enabled": bool(block.get("enabled")),
    }
    if key == "vless_reality":
        out["server_name"] = _str(block.get("server_name")) or "www.cloudflare.com"
        out["dest"] = _str(block.get("dest")) or "www.cloudflare.com:443"
        out["short_id"] = _str(block.get("short_id"))
        # публичный порт (SNI-mux на 443), если listen внутри netns другой
        pub = block.get("public_port")
        if pub is not None and str(pub).strip() != "":
            out["public_port"] = _port(pub, out["listen_port"])
    return out


def normalize_protocols(data: dict[str, Any] | None) -> dict[str, Any]:
    base = default_protocols()
    raw = data if isinstance(data, dict) else {}
    for key in ("amnezia", "wireguard", "vless_reality"):
        block = raw.get(key)
        if not isinstance(block, dict):
            continue
        cur = base[key]
        if "enabled" in block:
            cur["enabled"] = bool(block.get("enabled"))
        if key in ("amnezia", "wireguard"):
            default_port = DEFAULT_AMNEZIA_PORT if key == "amnezia" else DEFAULT_WG_PORT
            if "listen_port" in block:
                cur["listen_port"] = _port(block.get("listen_port"), default_port)
            if "endpoint_host" in block:
                cur["endpoint_host"] = _str(block.get("endpoint_host"))
            if "dns_primary" in block:
                cur["dns_primary"] = _str(block.get("dns_primary")) or cur["dns_primary"]
            if "dns_secondary" in block:
                cur["dns_secondary"] = _str(block.get("dns_secondary")) or cur["dns_secondary"]
        if key == "vless_reality":
            if "listen_port" in block:
                cur["listen_port"] = _port(block.get("listen_port"), DEFAULT_VLESS_PORT)
            if "public_port" in block and str(block.get("public_port") or "").strip() != "":
                cur["public_port"] = _port(block.get("public_port"), cur["listen_port"])
            if "endpoint_host" in block:
                cur["endpoint_host"] = _str(block.get("endpoint_host"))
            if "server_name" in block:
                cur["server_name"] = _str(block.get("server_name")) or cur["server_name"]
            if "dest" in block:
                cur["dest"] = _str(block.get("dest")) or cur["dest"]
            if "short_id" in block:
                cur["short_id"] = _str(block.get("short_id"))
        base[key] = cur
    return base


def read_protocols(admin_dir: Path) -> dict[str, Any]:
    path = protocols_path(admin_dir)
    if not path.exists():
        return default_protocols()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default_protocols()
    return normalize_protocols(data if isinstance(data, dict) else {})


def write_protocols(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    admin_dir.mkdir(parents=True, exist_ok=True)
    current = read_protocols(admin_dir)
    patch = body if isinstance(body, dict) else {}
    combined: dict[str, Any] = {}
    for key in ("amnezia", "wireguard", "vless_reality"):
        left = current.get(key) if isinstance(current.get(key), dict) else {}
        right = patch.get(key) if isinstance(patch.get(key), dict) else {}
        combined[key] = {**left, **right}
    merged = normalize_protocols(combined)
    path = protocols_path(admin_dir)
    path.write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return merged
