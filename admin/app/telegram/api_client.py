"""Минимальный клиент Telegram Bot API (urllib через default exit)."""

import http.client
import json
import logging
import socket
import ssl
import urllib.error
import urllib.request
from typing import Any

log = logging.getLogger("telegram.api")

_UA = "tunnel-ops-telegram/1.0"
_SO_BINDTODEVICE = 25


def _exit_iface() -> bytes:
    """Интерфейс default exit (как LLM), иначе awg-exit."""
    try:
        from app.exits import exit_tunnel as et
        from app.routing import routing_config as rc
        from app.services import _common

        routing = rc.read_routing(_common.ADMIN_DIR)
        def_id = str(routing.get("default_exit") or "").strip().lower()
        for row in et.load_routing_tunnels(_common.ADMIN_DIR, routing):
            rid = str(row.get("id") or "").strip().lower()
            if def_id and rid != def_id:
                continue
            iface = str(row.get("interface") or "").strip()
            if iface:
                return (iface + "\0").encode("ascii", errors="ignore")
            if def_id:
                break
    except Exception as exc:
        log.debug("telegram iface resolve: %s", exc)
    return b"awg-exit\0"


class _ExitHTTPSConnection(http.client.HTTPSConnection):
    """Исходящий HTTPS через exit (Telegram с enter WAN недоступен)."""

    def connect(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if self.timeout is not None:
            sock.settimeout(self.timeout)
        try:
            sock.setsockopt(socket.SOL_SOCKET, _SO_BINDTODEVICE, _exit_iface())
        except OSError:
            pass
        host = self.host
        port = self.port if self.port is not None else 443
        infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)
        if not infos:
            raise OSError("no IPv4 for " + str(host))
        sock.connect(infos[0][4])
        context = self._context or ssl.create_default_context()
        self.sock = context.wrap_socket(sock, server_hostname=host)


class _ExitHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_ExitHTTPSConnection, req, context=self._context)


def _url(token: str, method: str) -> str:
    return f"https://api.telegram.org/bot{token}/{method}"


def _post(token: str, method: str, payload: dict[str, Any], *, timeout: float = 35) -> dict[str, Any]:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        _url(token, method),
        data=body,
        headers={
            "Content-Type": "application/json",
            "User-Agent": _UA,
        },
        method="POST",
    )
    opener = urllib.request.build_opener(_ExitHTTPSHandler())
    try:
        with opener.open(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="ignore")
        try:
            data = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            data = {"ok": False, "description": raw or str(exc)}
        if not isinstance(data, dict):
            data = {"ok": False, "description": str(exc)}
        data.setdefault("ok", False)
        return data
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        return {"ok": False, "description": str(exc)}
    return data if isinstance(data, dict) else {"ok": False, "description": "bad response"}


def get_me(token: str) -> dict[str, Any]:
    return _post(token, "getMe", {}, timeout=15)


def send_message(token: str, chat_id: str, text: str, *, disable_preview: bool = True) -> dict[str, Any]:
    return _post(
        token,
        "sendMessage",
        {
            "chat_id": chat_id,
            "text": text[:4000],
            "disable_web_page_preview": disable_preview,
        },
        timeout=20,
    )


def get_updates(
    token: str,
    *,
    offset: int = 0,
    timeout: int = 25,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "timeout": max(1, min(int(timeout), 50)),
        "allowed_updates": ["message"],
    }
    if offset:
        payload["offset"] = int(offset)
    return _post(token, "getUpdates", payload, timeout=float(timeout) + 10)
