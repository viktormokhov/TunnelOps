"""Валидация argv и парсинг `ufw status numbered`."""

import ipaddress
import re
from typing import Any

_PROTO = frozenset({"tcp", "udp", "any"})
_ACTION = frozenset({"allow", "deny"})
_COMMENT_RE = re.compile(r"^[A-Za-z0-9._:/@+\s-]{0,80}$")
_STATUS_RULE_RE = re.compile(
    r"^\[\s*(\d+)\]\s+(\S+(?:\s+\(v6\))?)\s+"
    r"(ALLOW|DENY|REJECT|LIMIT)(?:\s+(IN|OUT))?\s+"
    r"(.+?)(?:\s+#\s*(.*))?$"
)


def validate_port(raw: str) -> str:
    """Порт или диапазон a:b (1–65535)."""
    s = (raw or "").strip()
    if not s:
        raise ValueError("port required")
    parts = s.split(":")
    if len(parts) > 2:
        raise ValueError("bad port")
    nums: list[int] = []
    for p in parts:
        if not p.isdigit():
            raise ValueError("bad port")
        n = int(p)
        if n < 1 or n > 65535:
            raise ValueError("bad port")
        nums.append(n)
    if len(nums) == 2 and nums[0] > nums[1]:
        raise ValueError("bad port range")
    return s


def validate_proto(raw: str) -> str:
    """tcp|udp|any."""
    s = (raw or "").strip().lower()
    if s not in _PROTO:
        raise ValueError("bad proto")
    return s


def validate_action(raw: str) -> str:
    """allow|deny."""
    s = (raw or "").strip().lower()
    if s not in _ACTION:
        raise ValueError("bad action")
    return s


def validate_cidr(raw: str | None) -> str:
    """Опциональный IPv4 CIDR; пусто = any."""
    s = (raw or "").strip()
    if not s or s.lower() in ("any", "anywhere"):
        return ""
    try:
        return str(ipaddress.ip_network(s, strict=False))
    except ValueError as exc:
        raise ValueError("bad cidr") from exc


def validate_comment(raw: str | None) -> str:
    """Безопасный комментарий ufw (без shell-метасимволов)."""
    s = (raw or "").strip()
    if not _COMMENT_RE.fullmatch(s):
        raise ValueError("bad comment")
    return s


def validate_rule_num(raw: int | str) -> int:
    """Номер правила ufw ≥ 1."""
    try:
        n = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("bad rule number") from exc
    if n < 1:
        raise ValueError("bad rule number")
    return n


def parse_status_text(text: str) -> dict[str, Any]:
    """Разобрать вывод `ufw status numbered` в enabled + rules."""
    enabled = bool(re.search(r"(?im)^Status:\s*active\b", text or ""))
    rules: list[dict[str, Any]] = []
    for line in (text or "").splitlines():
        m = _STATUS_RULE_RE.match(line.strip())
        if not m:
            continue
        num, to, action, direction, frm, comment = m.groups()
        act = f"{action} {direction}".strip() if direction else action
        frm = (frm or "").strip()
        comment = (comment or "").strip()
        if " #" in frm and not comment:
            frm, _, comment = frm.partition(" #")
            frm = frm.strip()
            comment = comment.strip()
        rules.append(
            {
                "num": int(num),
                "to": to,
                "action": act,
                "from": frm,
                "comment": comment,
            }
        )
    return {"enabled": enabled, "rules": rules}
