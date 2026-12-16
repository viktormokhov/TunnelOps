"""VLESS + Reality helpers for exit provision / enter outbounds."""

import base64
import json
import re
import secrets
import subprocess
import uuid
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

from app.i18n import t

DEFAULT_SERVER_NAME = "www.cloudflare.com"
DEFAULT_FLOW = "xtls-rprx-vision"
ENDPOINT_RE = re.compile(
    r"^(?:\[[0-9a-fA-F:]+\]|[\w.-]+):\d{1,5}$"
)
HOST_RE = re.compile(r"^(?:\[[0-9a-fA-F:]+\]|[\w.-]+)$")
SHORT_ID_RE = re.compile(r"^[0-9a-f]{0,16}$")
UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.I,
)


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def generate_reality_keypair(*, sing_box_bin: str | None = None) -> dict[str, str]:
    """Return Reality private/public keys (sing-box RawURLEncoding)."""
    bin_path = (sing_box_bin or "").strip()
    if bin_path and Path(bin_path).is_file():
        try:
            r = subprocess.run(
                [bin_path, "generate", "reality-keypair"],
                capture_output=True,
                text=True,
                timeout=20,
            )
            if r.returncode == 0:
                priv = pub = ""
                for line in (r.stdout or "").splitlines():
                    low = line.lower().strip()
                    if low.startswith("privatekey:"):
                        priv = line.split(":", 1)[1].strip()
                    elif low.startswith("publickey:"):
                        pub = line.split(":", 1)[1].strip()
                if priv and pub and pub[:1] not in "-+" and priv[:1] not in "-+":
                    return {"private_key": priv, "public_key": pub}
        except (OSError, subprocess.TimeoutExpired):
            pass

    # Некоторые клиенты криво парсят pbk с ведущим '-'/'+' в URI/поле.
    priv = pub = ""
    for _ in range(32):
        priv_key = X25519PrivateKey.generate()
        priv = _b64url(priv_key.private_bytes_raw())
        pub = _b64url(priv_key.public_key().public_bytes_raw())
        if pub[:1] not in "-+" and priv[:1] not in "-+":
            return {"private_key": priv, "public_key": pub}
    return {"private_key": priv, "public_key": pub}


def generate_short_id() -> str:
    # sing-box Reality short_id: max 8 bytes (16 hex).
    return secrets.token_hex(8)


def generate_uuid() -> str:
    return str(uuid.uuid4())


def normalize_dest(dest: str, server_name: str) -> str:
    raw = (dest or "").strip()
    if not raw:
        return f"{server_name}:443"
    if ":" not in raw:
        return f"{raw}:443"
    if not ENDPOINT_RE.match(raw):
        raise ValueError(t("err.reality_dest", dest=raw))
    return raw


def parse_dest(dest: str) -> tuple[str, int]:
    normalized = normalize_dest(dest, DEFAULT_SERVER_NAME)
    host, _, port_s = normalized.rpartition(":")
    return host, int(port_s)


def normalize_server_name(value: str | None) -> str:
    name = str(value or "").strip().lower().rstrip(".")
    if not name:
        return DEFAULT_SERVER_NAME
    if not HOST_RE.match(name):
        raise ValueError(t("err.reality_sni", name=name))
    return name


def normalize_vless_tunnel(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    endpoint = str(raw.get("endpoint", "")).strip()
    uuid_s = str(raw.get("uuid", "")).strip()
    public_key = str(raw.get("public_key", "")).strip()
    short_id = str(raw.get("short_id", "")).strip().lower()
    server_name = str(raw.get("server_name", "")).strip().lower().rstrip(".")
    dest = str(raw.get("dest", "")).strip()
    flow = str(raw.get("flow", "")).strip() or DEFAULT_FLOW
    if not endpoint or not ENDPOINT_RE.match(endpoint):
        return None
    if not uuid_s or not UUID_RE.match(uuid_s):
        return None
    if not public_key:
        return None
    if short_id and not SHORT_ID_RE.match(short_id):
        return None
    if not server_name:
        server_name = DEFAULT_SERVER_NAME
    try:
        dest = normalize_dest(dest, server_name)
    except ValueError:
        return None
    out: dict[str, Any] = {
        "endpoint": endpoint,
        "uuid": uuid_s,
        "public_key": public_key,
        "short_id": short_id,
        "server_name": server_name,
        "dest": dest,
        "flow": flow,
    }
    if raw.get("ddns") is not None:
        out["ddns"] = bool(raw.get("ddns"))
    if raw.get("ddns_hostname"):
        out["ddns_hostname"] = str(raw["ddns_hostname"]).strip().lower().rstrip(".")
    if raw.get("ddns_provider"):
        out["ddns_provider"] = str(raw["ddns_provider"]).strip().lower()
    return out


def tunnel_from_secrets(
    admin_dir: Path,
    exit_id: str,
    tunnel: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Rebuild a VLESS tunnel dict from secrets (+ optional partial tunnel)."""
    from app.exits import exit_secrets as es

    sec = es.load_secrets(admin_dir, exit_id) or {}
    base: dict[str, Any] = dict(tunnel) if isinstance(tunnel, dict) else {}
    if not str(base.get("endpoint") or "").strip():
        host = str(sec.get("ddns_hostname") or sec.get("ssh_host") or "").strip()
        port = int(sec.get("listen_port") or 0)
        if host and port:
            base["endpoint"] = f"{host}:{port}"
    if not str(base.get("uuid") or "").strip() and sec.get("uuid"):
        base["uuid"] = sec["uuid"]
    if not str(base.get("public_key") or "").strip() and sec.get("reality_public_key"):
        base["public_key"] = sec["reality_public_key"]
    if not str(base.get("short_id") or "").strip() and sec.get("short_id"):
        base["short_id"] = sec["short_id"]
    if not str(base.get("server_name") or "").strip() and sec.get("server_name"):
        base["server_name"] = sec["server_name"]
    if not str(base.get("dest") or "").strip() and sec.get("dest"):
        base["dest"] = sec["dest"]
    if not str(base.get("flow") or "").strip() and sec.get("flow"):
        base["flow"] = sec["flow"]
    if base.get("ddns") is None and "ddns" in sec:
        base["ddns"] = bool(sec.get("ddns"))
    if not base.get("ddns_hostname") and sec.get("ddns_hostname"):
        base["ddns_hostname"] = sec["ddns_hostname"]
    if not base.get("ddns_provider") and sec.get("ddns_provider"):
        base["ddns_provider"] = sec["ddns_provider"]
    return normalize_vless_tunnel(base)


def merge_vless_tunnel(
    incoming: dict[str, Any] | None,
    existing: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """Merge VLESS tunnel patches without running AWG normalize_tunnel."""
    if incoming is None:
        return normalize_vless_tunnel(existing) if existing else None
    merged = dict(existing or {})
    merged.update({k: v for k, v in incoming.items() if v is not None})
    return normalize_vless_tunnel(merged) or normalize_vless_tunnel(existing)


def split_endpoint(endpoint: str) -> tuple[str, int]:
    if not ENDPOINT_RE.match(endpoint):
        raise ValueError(t("err.endpoint", endpoint=endpoint))
    host, _, port_s = endpoint.rpartition(":")
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    return host, int(port_s)


def render_remote_config(
    *,
    listen_port: int,
    uuid_s: str,
    private_key: str,
    short_id: str,
    server_name: str,
    dest: str,
    flow: str = DEFAULT_FLOW,
) -> dict[str, Any]:
    hs_host, hs_port = parse_dest(dest)
    return {
        "log": {"level": "warn", "timestamp": True},
        "inbounds": [
            {
                "type": "vless",
                "tag": "vless-in",
                "listen": "::",
                "listen_port": int(listen_port),
                "users": [
                    {
                        "name": "enter",
                        "uuid": uuid_s,
                        "flow": flow,
                    }
                ],
                "tls": {
                    "enabled": True,
                    "server_name": server_name,
                    "reality": {
                        "enabled": True,
                        "handshake": {
                            "server": hs_host,
                            "server_port": hs_port,
                        },
                        "private_key": private_key,
                        "short_id": [short_id] if short_id else [""],
                    },
                },
            }
        ],
        "outbounds": [{"type": "direct", "tag": "direct"}],
        "route": {"final": "direct"},
    }


def render_remote_config_text(**kwargs: Any) -> str:
    return json.dumps(render_remote_config(**kwargs), indent=2, ensure_ascii=False) + "\n"


def build_enter_outbound(
    *,
    tag: str,
    tunnel: dict[str, Any],
) -> dict[str, Any]:
    host, port = split_endpoint(str(tunnel["endpoint"]))
    return {
        "type": "vless",
        "tag": tag,
        "server": host,
        "server_port": port,
        "uuid": tunnel["uuid"],
        "flow": tunnel.get("flow") or DEFAULT_FLOW,
        "tls": {
            "enabled": True,
            "server_name": tunnel.get("server_name") or DEFAULT_SERVER_NAME,
            "utls": {"enabled": True, "fingerprint": "chrome"},
            "reality": {
                "enabled": True,
                "public_key": tunnel["public_key"],
                "short_id": tunnel.get("short_id") or "",
            },
        },
    }


def tcp_endpoint_reachable(endpoint: str, *, timeout: float = 3.0) -> bool:
    import socket

    try:
        host, port = split_endpoint(endpoint)
    except ValueError:
        return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def clash_outbound_alive(
    tag: str,
    *,
    timeout_ms: int = 4000,
    probe_url: str = "http://www.gstatic.com/generate_204",
) -> bool:
    """True when Clash API reports a delay for this outbound (real VLESS/AWG path)."""
    import urllib.error
    import urllib.parse
    import urllib.request

    from app.config.settings import settings

    tag = (tag or "").strip()
    if not tag:
        return False
    base = (settings.clash_api_url or "").rstrip("/")
    secret = (settings.clash_api_secret or "").strip()
    if not base:
        return False
    q = urllib.parse.urlencode({"timeout": int(timeout_ms), "url": probe_url})
    url = f"{base}/proxies/{urllib.parse.quote(tag)}/delay?{q}"
    headers = {"Authorization": f"Bearer {secret}"} if secret else {}
    try:
        with urllib.request.urlopen(
            urllib.request.Request(url, headers=headers),
            timeout=max(2.0, timeout_ms / 1000.0 + 1.5),
        ) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError):
        return False
    try:
        data = json.loads(raw) if raw else {}
    except json.JSONDecodeError:
        return False
    delay = data.get("delay")
    return isinstance(delay, (int, float)) and delay > 0
