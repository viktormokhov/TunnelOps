"""Docker via host-agent (allowlist) or local docker CLI fallback."""

import json
import os
import socket
import subprocess
from pathlib import Path
from typing import Any, Callable

from app.config.settings import settings

LineCb = Callable[[str], None]


def _inspect_name_and_format(argv: list[str]) -> tuple[str, str | None]:
    """Разобрать `docker inspect` argv → (container, format|None)."""
    fmt: str | None = None
    name = ""
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("-f", "--format"):
            if i + 1 < len(argv):
                fmt = argv[i + 1]
                i += 2
                continue
            i += 1
            continue
        if arg.startswith("-"):
            i += 1
            continue
        name = arg
        i += 1
    return name, fmt


def agent_sock() -> Path | None:
    raw = (getattr(settings, "host_agent_sock", None) or "").strip()
    if not raw:
        raw = os.environ.get("HOST_AGENT_SOCK", "/var/run/tunnel-ops-agent/agent.sock").strip()
    if not raw or raw in ("0", "off", "false"):
        return None
    path = Path(raw)
    return path if path.exists() else None


def _http_unix(method: str, path: str, body: dict | None = None, *, timeout: float = 120) -> dict[str, Any]:
    sock_path = agent_sock()
    if sock_path is None:
        raise FileNotFoundError("host-agent sock missing")
    payload = b""
    headers = [f"{method} {path} HTTP/1.1", "Host: localhost", "Connection: close"]
    if body is not None:
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers.append("Content-Type: application/json")
        headers.append(f"Content-Length: {len(payload)}")
    else:
        headers.append("Content-Length: 0")
    req = ("\r\n".join(headers) + "\r\n\r\n").encode("ascii") + payload
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        sock.connect(str(sock_path))
        sock.sendall(req)
        chunks: list[bytes] = []
        while True:
            data = sock.recv(65536)
            if not data:
                break
            chunks.append(data)
    raw = b"".join(chunks)
    sep = raw.find(b"\r\n\r\n")
    if sep < 0:
        raise RuntimeError("host-agent: bad response")
    head = raw[:sep].decode("iso-8859-1", errors="replace")
    status = 0
    if head.startswith("HTTP/"):
        try:
            status = int(head.split(" ", 2)[1])
        except (IndexError, ValueError):
            status = 0
    data = raw[sep + 4 :]
    try:
        parsed = json.loads(data.decode("utf-8") or "{}")
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"host-agent: bad json ({status})") from exc
    if not isinstance(parsed, dict):
        raise RuntimeError("host-agent: non-object")
    if status >= 400 and "error" in parsed:
        raise RuntimeError(str(parsed.get("error") or f"http {status}"))
    return parsed


def _completed(payload: dict[str, Any]) -> subprocess.CompletedProcess[str]:
    code = payload.get("code")
    return subprocess.CompletedProcess(
        args=["host-agent"],
        returncode=int(code) if code is not None else (0 if payload.get("ok") else 1),
        stdout=str(payload.get("stdout") or ""),
        stderr=str(payload.get("stderr") or ""),
    )


def run(
    cmd: list[str],
    *,
    input_text: str | None = None,
    input: str | None = None,  # noqa: A002 — subprocess.run compat
    timeout: int = 60,
    capture_output: bool = True,
    text: bool = True,
    check: bool = False,
) -> subprocess.CompletedProcess[str]:
    """subprocess.run-compatible for docker CLI; routes through host-agent when present."""
    if input_text is None:
        input_text = input
    if not cmd:
        raise ValueError("empty cmd")
    sock = agent_sock()
    if sock is None or cmd[0] != "docker":
        return subprocess.run(
            cmd,
            input=input_text,
            capture_output=capture_output,
            text=text,
            timeout=timeout,
            check=check,
        )

    argv = cmd[1:]
    if not argv:
        raise ValueError("docker: missing args")

    try:
        if argv[0] == "exec":
            rest = argv[1:]
            if rest and rest[0] == "-i":
                rest = rest[1:]
            if not rest:
                raise RuntimeError("docker exec: missing container")
            container, *exec_cmd = rest
            if exec_cmd[:1] == ["-i"]:
                exec_cmd = exec_cmd[1:]
            payload = _http_unix(
                "POST",
                "/exec",
                {"container": container, "cmd": exec_cmd, "stdin": input_text, "timeout": timeout},
                timeout=float(timeout) + 5,
            )
            result = _completed(payload)
        elif argv[0] == "inspect":
            # docker inspect [options] name — имя не всегда argv[-1] (после --format идёт шаблон).
            name, fmt = _inspect_name_and_format(argv[1:])
            if not name:
                raise RuntimeError("docker inspect: missing container")
            payload = _http_unix("GET", f"/inspect/{name}", timeout=float(timeout) + 2)
            raw = str(payload.get("stdout") or "")
            if fmt and payload.get("ok"):
                try:
                    rows = json.loads(raw)
                    row = rows[0] if isinstance(rows, list) else rows
                    compact = fmt.replace(" ", "")
                    if fmt == "{{.State.Running}}":
                        raw = "true" if (row.get("State") or {}).get("Running") else "false"
                    elif "json.State" in compact or "json .State" in fmt:
                        raw = json.dumps(row.get("State") or {}, ensure_ascii=False)
                    elif "range.Mounts" in compact and "start.sh" in fmt:
                        # {{range .Mounts}}{{if eq .Destination "/opt/amnezia/start.sh"}}{{.Source}}…
                        raw = ""
                        for mount in row.get("Mounts") or []:
                            if not isinstance(mount, dict):
                                continue
                            if str(mount.get("Destination") or "") == "/opt/amnezia/start.sh":
                                raw = str(mount.get("Source") or "")
                                break
                    elif "range.Mounts" in compact:
                        # прочие Mounts-шаблоны: отдать полный inspect JSON
                        pass
                except (TypeError, ValueError, json.JSONDecodeError, IndexError, KeyError):
                    pass
            code = payload.get("code")
            result = subprocess.CompletedProcess(
                args=cmd,
                returncode=int(code) if code is not None else (0 if payload.get("ok") else 1),
                stdout=raw + ("\n" if raw and not raw.endswith("\n") else ""),
                stderr=str(payload.get("stderr") or ""),
            )
        elif argv[0] == "restart":
            name = argv[-1]
            payload = _http_unix("POST", "/restart", {"container": name}, timeout=float(timeout) + 5)
            result = _completed(payload)
        elif argv[0] == "logs":
            name = argv[-1]
            tail = "200"
            since = ""
            if "--tail" in argv:
                i = argv.index("--tail")
                if i + 1 < len(argv):
                    tail = argv[i + 1]
            until = ""
            if "--since" in argv:
                i = argv.index("--since")
                if i + 1 < len(argv):
                    since = argv[i + 1]
            if "--until" in argv:
                i = argv.index("--until")
                if i + 1 < len(argv):
                    until = argv[i + 1]
            q = f"/logs/{name}?tail={tail}"
            if since:
                q += f"&since={since}"
            if until:
                q += f"&until={until}"
            payload = _http_unix("GET", q, timeout=float(timeout) + 5)
            result = _completed(payload)
        elif argv[0] == "run":
            raise RuntimeError("docker run denied: use host-agent /script")
        else:
            raise RuntimeError(f"docker {argv[0]} denied by host-agent")
    except FileNotFoundError:
        return subprocess.run(
            cmd,
            input=input_text,
            capture_output=capture_output,
            text=text,
            timeout=timeout,
            check=check,
        )

    if check and result.returncode != 0:
        raise subprocess.CalledProcessError(
            result.returncode,
            cmd,
            output=result.stdout,
            stderr=result.stderr,
        )
    return result


def run_script(
    name: str,
    *,
    argv: list[str] | None = None,
    env: dict[str, str] | None = None,
    timeout: int = 900,
    on_line: LineCb | None = None,
) -> list[str]:
    """Run allowlisted host script via agent (or direct bash if no agent — local only)."""
    sock = agent_sock()
    if sock is not None:
        payload = _http_unix(
            "POST",
            "/script",
            {"name": name, "argv": argv or [], "env": env or {}, "timeout": timeout},
            timeout=float(timeout) + 10,
        )
        lines = list(payload.get("lines") or [])
        if not lines:
            text = str(payload.get("stdout") or "").strip()
            lines = [ln for ln in text.splitlines() if ln.strip()] if text else []
        if on_line:
            for ln in lines:
                on_line(ln)
        if not payload.get("ok"):
            err = str(payload.get("stderr") or payload.get("error") or f"exit {payload.get('code')}")
            msg = f"{name}: FAIL ({err})"
            lines.append(msg)
            if on_line:
                on_line(msg)
        return lines

    # Local/dev fallback: scripts next to repo checkout when present.
    host_scripts = Path(os.environ.get("TUNNEL_OPS_HOST_DIR", "/opt/tunnel-ops-host")) / "scripts"
    script = host_scripts / name
    if not script.is_file():
        msg = f"{name}: FAIL (no host-agent and missing {script})"
        if on_line:
            on_line(msg)
        return [msg]
    merged = os.environ.copy()
    if env:
        merged.update(env)
    lines: list[str] = []
    try:
        proc = subprocess.Popen(
            ["bash", str(script), *(argv or [])],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env=merged,
        )
        assert proc.stdout is not None
        for raw in proc.stdout:
            text = raw.rstrip("\n\r")
            if not text.strip():
                continue
            lines.append(text.strip())
            if on_line:
                on_line(text.strip())
        code = proc.wait(timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as exc:
        msg = f"{name}: FAIL ({exc})"
        lines.append(msg)
        if on_line:
            on_line(msg)
        return lines
    if code != 0 and not any("FAIL" in ln for ln in lines):
        msg = f"{name}: FAIL (exit {code})"
        lines.append(msg)
        if on_line:
            on_line(msg)
    return lines
