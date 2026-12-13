"""Host UFW через allowlisted firewall-ufw.sh."""

import json
from typing import Any

from fastapi import HTTPException

from app.firewall_ufw import (
    parse_status_text,
    validate_action,
    validate_cidr,
    validate_comment,
    validate_port,
    validate_proto,
    validate_rule_num,
)
from app.infra import dockerutil


def _script_lines(argv: list[str], *, timeout: int = 60) -> list[str]:
    return dockerutil.run_script("firewall-ufw.sh", argv=argv, timeout=timeout)


def get_status() -> dict[str, Any]:
    """Статус host UFW (enabled + numbered rules)."""
    lines = _script_lines(["status"], timeout=30)
    text = "\n".join(lines).strip()
    if not text:
        return {"enabled": False, "rules": []}
    try:
        data = json.loads(text)
        if isinstance(data, dict) and "rules" in data:
            return {
                "enabled": bool(data.get("enabled")),
                "rules": list(data.get("rules") or []),
                "policies": list(data.get("policies") or []),
                "docker": list(data.get("docker") or []),
                "nat": list(data.get("nat") or []),
            }
    except json.JSONDecodeError:
        pass
    if any("FAIL" in ln for ln in lines):
        raise HTTPException(502, text[-400:] or "firewall status failed")
    base = parse_status_text(text)
    base.update({"policies": [], "docker": [], "nat": []})
    return base


def add_rule(
    *,
    action: str,
    proto: str,
    port: str,
    source: str | None = None,
    comment: str | None = None,
) -> dict[str, Any]:
    """Добавить allow/deny правило."""
    try:
        act = validate_action(action)
        pr = validate_proto(proto)
        pt = validate_port(port)
        src = validate_cidr(source)
        cm = validate_comment(comment)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    argv = [act, pr, pt, src or "any", cm]
    lines = _script_lines(argv, timeout=30)
    text = "\n".join(lines)
    if any("FAIL" in ln for ln in lines) or "OK" not in text:
        raise HTTPException(502, text[-400:] or "firewall add failed")
    return get_status()


def delete_rule(num: int | str) -> dict[str, Any]:
    """Удалить правило по номеру ufw."""
    try:
        n = validate_rule_num(num)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    lines = _script_lines(["delete", str(n)], timeout=30)
    text = "\n".join(lines)
    if any("FAIL" in ln for ln in lines) or "OK" not in text:
        raise HTTPException(502, text[-400:] or "firewall delete failed")
    return get_status()


def replace_rule(
    num: int | str,
    *,
    action: str,
    proto: str,
    port: str,
    source: str | None = None,
    comment: str | None = None,
) -> dict[str, Any]:
    """Заменить правило: валидация → delete → add (ufw без update)."""
    try:
        n = validate_rule_num(num)
        act = validate_action(action)
        pr = validate_proto(proto)
        pt = validate_port(port)
        src = validate_cidr(source)
        cm = validate_comment(comment)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    del_lines = _script_lines(["delete", str(n)], timeout=30)
    del_text = "\n".join(del_lines)
    if any("FAIL" in ln for ln in del_lines) or "OK" not in del_text:
        raise HTTPException(502, del_text[-400:] or "firewall delete failed")
    argv = [act, pr, pt, src or "any", cm]
    add_lines = _script_lines(argv, timeout=30)
    add_text = "\n".join(add_lines)
    if any("FAIL" in ln for ln in add_lines) or "OK" not in add_text:
        raise HTTPException(502, add_text[-400:] or "firewall replace add failed")
    return get_status()
