#!/usr/bin/env python3
"""Allowlist host agent for tunnel-ops (no raw docker.sock in admin)."""

import json
import os
import re
import socket
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOST_DIR = Path(os.environ.get("TUNNEL_OPS_HOST_DIR", "/opt/tunnel-ops-host"))
SCRIPTS = HOST_DIR / "scripts"
# Sock в отдельном run/ — в tunnel-ops монтируем каталог, не файл (иначе unlink при рестарте агента ломает mount).
SOCK = Path(os.environ.get("TUNNEL_OPS_AGENT_SOCK", str(HOST_DIR / "run" / "agent.sock")))

SCRIPT_ALLOW = frozenset(
    os.environ.get(
        "TUNNEL_OPS_AGENT_SCRIPTS",
        ",".join(
            [
                "apply-protocol-amnezia.sh",
                "apply-protocol-vless.sh",
                "wg-plain-cmd.sh",
                "install-ndpi-blocks.sh",
                "apply-access-policy.sh",
                "ensure-wg-plain.sh",
                "publish-wg-plain-port.sh",
                "ensure-lan-access.sh",
                "write-amnezia-start.sh",
                "sync-clients-table.sh",
                "firewall-ufw.sh",
                "apt-updates-status.sh",
                "update-component.sh",
                "exit-vless-traffic.sh",
                "vless-presence-peers.sh",
            ]
        ),
    ).split(",")
)

CONTAINER_ALLOW = frozenset(
    c
    for c in os.environ.get(
        "TUNNEL_OPS_AGENT_CONTAINERS",
        "amnezia-awg2,vpn-core,sing-box-router,tunnel-ops,vless-tcp-map,adguardhome",
    ).split(",")
    if c.strip()
)

_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]*$")


def _ok_name(name: str) -> bool:
    return bool(name) and bool(_NAME_RE.fullmatch(name)) and name in CONTAINER_ALLOW


def _json_body(handler: BaseHTTPRequestHandler) -> dict:
    length = int(handler.headers.get("Content-Length") or 0)
    raw = handler.rfile.read(length) if length else b"{}"
    try:
        data = json.loads(raw.decode("utf-8") or "{}")
    except json.JSONDecodeError as exc:
        raise ValueError(f"bad json: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("body must be object")
    return data


def _reply(handler: BaseHTTPRequestHandler, code: int, payload: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def _run_docker(argv: list[str], *, stdin: str | None = None, timeout: int = 120) -> dict:
    try:
        r = subprocess.run(
            ["docker", *argv],
            input=stdin,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": 124, "stdout": "", "stderr": "timeout"}
    except OSError as exc:
        return {"ok": False, "code": 127, "stdout": "", "stderr": str(exc)}
    return {
        "ok": r.returncode == 0,
        "code": int(r.returncode),
        "stdout": r.stdout or "",
        "stderr": r.stderr or "",
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("to-host-agent: " + (fmt % args) + "\n")

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path.startswith("/inspect/"):
            name = path[len("/inspect/") :]
            if not _ok_name(name):
                return _reply(self, 403, {"ok": False, "error": "container denied"})
            return _reply(self, 200, _run_docker(["inspect", name], timeout=15))
        if path.startswith("/logs/"):
            name = path[len("/logs/") :]
            if not _ok_name(name):
                return _reply(self, 403, {"ok": False, "error": "container denied"})
            qs = {}
            if "?" in self.path:
                for part in self.path.split("?", 1)[1].split("&"):
                    if "=" in part:
                        k, v = part.split("=", 1)
                        qs[k] = v
            argv = ["logs", "--tail", qs.get("tail", "200")]
            if qs.get("since"):
                argv.extend(["--since", qs["since"]])
            if qs.get("until"):
                argv.extend(["--until", qs["until"]])
            argv.append(name)
            return _reply(self, 200, _run_docker(argv, timeout=60))
        if path == "/health":
            return _reply(self, 200, {"ok": True})
        return _reply(self, 404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            data = _json_body(self)
        except ValueError as exc:
            return _reply(self, 400, {"ok": False, "error": str(exc)})

        if self.path == "/exec":
            name = str(data.get("container") or "").strip()
            cmd = data.get("cmd")
            if not _ok_name(name):
                return _reply(self, 403, {"ok": False, "error": "container denied"})
            if not isinstance(cmd, list) or not cmd or not all(isinstance(x, str) for x in cmd):
                return _reply(self, 400, {"ok": False, "error": "cmd must be string list"})
            stdin = data.get("stdin")
            if stdin is not None and not isinstance(stdin, str):
                return _reply(self, 400, {"ok": False, "error": "stdin must be string"})
            timeout = int(data.get("timeout") or 60)
            argv = ["exec", "-i", name, *cmd]
            return _reply(self, 200, _run_docker(argv, stdin=stdin, timeout=timeout))

        if self.path == "/restart":
            name = str(data.get("container") or "").strip()
            if not _ok_name(name):
                return _reply(self, 403, {"ok": False, "error": "container denied"})
            return _reply(self, 200, _run_docker(["restart", name], timeout=120))

        if self.path == "/script":
            name = str(data.get("name") or "").strip()
            if name not in SCRIPT_ALLOW or "/" in name or ".." in name:
                return _reply(self, 403, {"ok": False, "error": "script denied"})
            script = SCRIPTS / name
            if not script.is_file():
                return _reply(self, 404, {"ok": False, "error": f"missing {script}"})
            argv_extra = data.get("argv") or []
            if not isinstance(argv_extra, list) or not all(isinstance(x, str) for x in argv_extra):
                return _reply(self, 400, {"ok": False, "error": "argv must be string list"})
            env = os.environ.copy()
            extra_env = data.get("env") or {}
            if not isinstance(extra_env, dict):
                return _reply(self, 400, {"ok": False, "error": "env must be object"})
            for key, val in extra_env.items():
                if not isinstance(key, str) or not isinstance(val, str):
                    return _reply(self, 400, {"ok": False, "error": "env keys/values must be strings"})
                if not re.fullmatch(r"[A-Z][A-Z0-9_]*", key):
                    return _reply(self, 400, {"ok": False, "error": f"bad env key {key}"})
                env[key] = val
            timeout = int(data.get("timeout") or 900)
            try:
                r = subprocess.run(
                    ["bash", str(script), *argv_extra],
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                    check=False,
                    env=env,
                    cwd=str(SCRIPTS),
                )
            except subprocess.TimeoutExpired:
                return _reply(self, 200, {"ok": False, "code": 124, "stdout": "", "stderr": "timeout"})
            out = (r.stdout or "") + (("\n" + r.stderr) if r.stderr else "")
            return _reply(
                self,
                200,
                {
                    "ok": r.returncode == 0,
                    "code": int(r.returncode),
                    "stdout": out,
                    "stderr": "",
                    "lines": [ln for ln in out.splitlines() if ln.strip()],
                },
            )

        return _reply(self, 404, {"ok": False, "error": "not found"})


class UnixHTTPServer(HTTPServer):
    address_family = socket.AF_UNIX

    def server_bind(self) -> None:
        SOCK.parent.mkdir(parents=True, exist_ok=True)
        if SOCK.exists():
            SOCK.unlink()
        super().server_bind()
        os.chmod(SOCK, 0o660)
        try:
            import grp

            os.chown(SOCK, 0, grp.getgrnam("docker").gr_gid)
        except (KeyError, OSError, PermissionError):
            pass


def main() -> int:
    server = UnixHTTPServer(str(SOCK), Handler)
    print(f"to-host-agent: listen {SOCK}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if SOCK.exists():
            SOCK.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
