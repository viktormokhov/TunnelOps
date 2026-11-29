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
    used = _used_ns(routing)
    n = 2
    while n in used:
        n += 1
        if n > 250:
            raise RuntimeError("no free 10.77.n subnet")
    return n

def enter_address(n: int) -> str:
    return f"10.77.{n}.2/32"

def exit_address(n: int) -> str:
    return f"10.77.{n}.1/24"