"""Адреса линка enter↔exit (10.77.n.0/30) и AllowedIPs на exit."""

from __future__ import annotations

import ipaddress
import re
from typing import Any

ADDR_N_RE = re.compile(r"^10\.77\.(\d+)\.")
RESERVED = {0, 1}  # early subnets reserved for long-lived exits


def _used_ns(routing: dict[str, Any]) -> set[int]:
    used = set(RESERVED)
    for row in routing.get("custom_exits") or []:
        tunnel = row.get("tunnel") or {}
        addr = str(tunnel.get("address") or "")
        m = ADDR_N_RE.match(addr)
        if m:
            used.add(int(m.group(1)))
    return used


def allocate_subnet_n(routing: dict[str, Any]) -> int:
    """Следующий свободный n для 10.77.n.0/30."""
    used = _used_ns(routing)
    n = 2
    while n in used:
        n += 1
        if n > 250:
            raise RuntimeError("no free 10.77.n subnet")
    return n


def enter_address(n: int) -> str:
    """Адрес enter на линке."""
    return f"10.77.{n}.2/30"


def exit_address(n: int) -> str:
    """Адрес exit на линке."""
    return f"10.77.{n}.1/30"


def enter_peer_ip(n: int) -> str:
    """AllowedIPs enter на стороне exit (/32)."""
    return f"10.77.{n}.2/32"


def normalize_internal_subnet(raw: str | None) -> str | None:
    """Валидный IPv4 CIDR или None."""
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        net = ipaddress.ip_network(text, strict=False)
    except ValueError as exc:
        raise ValueError(f"invalid internal_subnet: {text}") from exc
    if net.version != 4:
        raise ValueError("internal_subnet must be IPv4")
    return str(net)


def peer_allowed_ips(n: int, internal_subnet: str | None = None) -> str:
    """AllowedIPs пира enter на exit: линк + опционально внутренняя сеть."""
    base = enter_peer_ip(n)
    cidr = normalize_internal_subnet(internal_subnet)
    if cidr:
        return f"{base}, {cidr}"
    return base
