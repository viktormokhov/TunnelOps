"""Trigger host-side protocol apply scripts via docker (admin has docker.sock)."""

import subprocess
from collections.abc import Callable
from typing import Any

# Symlinks created by compose-bootstrap.sh (resolve to the git clone).
# Paths are on the *host* — tunnel-ops does not mount them; probe via docker -v.
HOST_DIR = "/opt/tunnel-ops-host"
HOST_SCRIPTS = f"{HOST_DIR}/scripts"
HOST_COMPOSE = f"{HOST_DIR}/compose"
# Prefer compose ./sing-box (same tree tunnel-ops mounts) over a stale /opt/sing-box copy.
SING_BOX_HOST_DEFAULT = "/opt/sing-box"

LineCb = Callable[[str], None]


def _host_path_exists(path: str, *, is_dir: bool = True) -> bool:
    """True if path exists on the Docker host (not inside tunnel-ops).

    Probe via /:/host mount so a missing path is not created as an empty bind
    source. Absolute symlinks under /opt/... → /home/... are resolved under /host.
    """
    test_flag = "-d" if is_dir else "-e"
    # Resolve abs/rel symlinks so /opt/tunnel-ops-host/scripts → /home/... works.
    probe = (
        f'p="/host{path}"; '
        "for _ in 1 2 3 4 5 6 7 8; do "
        '[ -L "$p" ] || break; '
        't=$(readlink "$p"); '
        'case "$t" in /*) p="/host$t";; *) p="$(dirname "$p")/$t";; esac; '
        "done; "
        f'test {test_flag} "$p"'
    )
    try:
        r = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "-v",
                "/:/host:ro",
                "ubuntu:24.04",
                "bash",
                "-c",
                probe,
            ],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def _host_dir_exists(path: str) -> bool:
    return _host_path_exists(path, is_dir=True)


def _host_repo_root() -> str | None:
    """Read /opt/tunnel-ops-host/REPO (realpath of the git clone)."""
    try:
        r = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "-v",
                "/:/host:ro",
                "ubuntu:24.04",
                "bash",
                "-c",
                f'p="/host{HOST_DIR}/REPO"; '
                '[ -f "$p" ] || exit 1; '
                'tr -d "\\r\\n" <"$p"',
            ],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        if r.returncode != 0:
            return None
        root = (r.stdout or "").strip()
        return root or None
    except (OSError, subprocess.TimeoutExpired):
        return None


def _resolve_sing_box_host() -> str:
    """Host path with protocols.json that matches the admin UI mount.

    Prefer a tree that already has admin/protocols.json. REPO may point at
    compose-only (/opt/tunnel-ops-host/compose) without a sing-box copy —
    Moscow keeps live state under /opt/sing-box (same path tunnel-ops mounts).
    """
    candidates: list[str] = [SING_BOX_HOST_DEFAULT]
    repo = _host_repo_root()
    if repo:
        candidates.append(f"{repo}/sing-box")
    if _host_dir_exists(HOST_COMPOSE):
        candidates.append(f"{HOST_COMPOSE}/sing-box")
    seen: set[str] = set()
    for path in candidates:
        if path in seen:
            continue
        seen.add(path)
        if _host_path_exists(f"{path}/admin/protocols.json", is_dir=False):
            return path
    for path in candidates:
        if _host_dir_exists(path):
            return path
    return SING_BOX_HOST_DEFAULT


def _run_host_script_lines(
    script_name: str,
    *,
    timeout: int = 900,
    on_line: LineCb | None = None,
) -> list[str]:
    script = f"{HOST_SCRIPTS}/{script_name}"
    if not _host_dir_exists(HOST_SCRIPTS):
        msg = f"{script_name}: FAIL (no {HOST_SCRIPTS} on the host — run compose-bootstrap.sh)"
        if on_line:
            on_line(msg)
        return [msg]

    # Host docker CLI alone is not enough: `docker compose` is a CLI plugin.
    # Only mount plugin dirs that already exist (docker creates missing -v sources).
    plugin_dirs = [
        p
        for p in (
            "/usr/local/lib/docker/cli-plugins",
            "/usr/libexec/docker/cli-plugins",
        )
        if _host_dir_exists(p)
    ]
    plugin_path = ":".join(plugin_dirs) if plugin_dirs else ""
    sing_box_host = _resolve_sing_box_host()

    cmd = [
        "docker",
        "run",
        "--rm",
        "-v",
        f"{HOST_SCRIPTS}:{HOST_SCRIPTS}:ro",
        "-v",
        f"{HOST_COMPOSE}:{HOST_COMPOSE}",
        "-v",
        f"{sing_box_host}:{sing_box_host}",
        "-v",
        "/opt/amnezia:/opt/amnezia",
        "-v",
        "/opt/amnezia-awg2-data:/opt/amnezia-awg2-data",
        "-v",
        "/var/run/docker.sock:/var/run/docker.sock",
        "-v",
        "/usr/bin/docker:/usr/bin/docker:ro",
    ]
    for pdir in plugin_dirs:
        cmd.extend(["-v", f"{pdir}:{pdir}:ro"])
    cmd.extend(
        [
            "-e",
            f"SING_BOX_DIR={sing_box_host}",
            "-e",
            f"SING_BOX_HOST={sing_box_host}",
            "-e",
            "AMNEZIA_CONTAINER=amnezia-awg2",
            "-e",
            "VPN_CORE_CONTAINER=vpn-core",
            "-e",
            f"TUNNEL_OPS_COMPOSE_DIR={HOST_COMPOSE}",
        ]
    )
    if plugin_path:
        cmd.extend(["-e", f"DOCKER_CLI_PLUGIN_PATH={plugin_path}"])
    cmd.extend(
        [
            "ubuntu:24.04",
            "bash",
            script,
        ]
    )
    lines: list[str] = []
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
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
        msg = f"{script_name}: FAIL ({exc})"
        if on_line:
            on_line(msg)
        return [*lines, msg]
    if not lines:
        fallback = "ok" if code == 0 else f"exit {code}"
        lines = [fallback]
        if on_line:
            on_line(fallback)
    if code != 0 and not any("FAIL" in ln for ln in lines):
        msg = f"{script_name}: FAIL (exit {code})"
        lines.append(msg)
        if on_line:
            on_line(msg)
    return lines


def apply_amnezia_steps(
    protocol_cfg: dict[str, Any] | None = None,
    *,
    on_line: LineCb | None = None,
) -> list[str]:
    """Run host apply; return log lines for UI progress."""
    _ = protocol_cfg
    return _run_host_script_lines("apply-protocol-amnezia.sh", on_line=on_line)


def apply_amnezia(protocol_cfg: dict[str, Any] | None = None) -> str:
    """Apply Amnezia inbound from protocols.json on the host."""
    lines = apply_amnezia_steps(protocol_cfg)
    tail = lines[-3:] if lines else []
    msg = " | ".join(tail)
    if any("FAIL" in s for s in lines):
        return f"apply-protocol-amnezia.sh: FAIL ({msg})"
    return f"apply-protocol-amnezia.sh: OK ({msg})"


def apply_wireguard(protocol_cfg: dict[str, Any] | None = None) -> str:
    """Placeholder until Task 6."""
    _ = protocol_cfg
    return "apply-protocol-wireguard: skipped (not implemented)"


def apply_vless_steps(
    protocol_cfg: dict[str, Any] | None = None,
    *,
    on_line: LineCb | None = None,
) -> list[str]:
    """UFW TCP for client VLESS inbound."""
    _ = protocol_cfg
    return _run_host_script_lines("apply-protocol-vless.sh", on_line=on_line)


def apply_vless(protocol_cfg: dict[str, Any] | None = None) -> str:
    """Apply VLESS Reality inbound firewall from protocols.json."""
    lines = apply_vless_steps(protocol_cfg)
    tail = lines[-3:] if lines else []
    msg = " | ".join(tail)
    if any("FAIL" in s for s in lines):
        return f"apply-protocol-vless.sh: FAIL ({msg})"
    return f"apply-protocol-vless.sh: OK ({msg})"
