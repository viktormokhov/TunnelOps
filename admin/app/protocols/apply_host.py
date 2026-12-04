"""Trigger host-side protocol apply scripts via host-agent (no docker.sock)."""

from collections.abc import Callable
from typing import Any

from app.infra import dockerutil

LineCb = Callable[[str], None]


def _run_host_script_lines(
    script_name: str,
    *,
    timeout: int = 900,
    on_line: LineCb | None = None,
) -> list[str]:
    return dockerutil.run_script(script_name, timeout=timeout, on_line=on_line)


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
