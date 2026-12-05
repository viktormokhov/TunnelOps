"""API host UFW: список / добавление / изменение / удаление правил."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.api.deps import require_auth
from app.services import firewall_ops

router = APIRouter(prefix="/api", tags=["firewall"])


class FirewallRuleBody(BaseModel):
    """Тело POST/PUT /api/firewall/rules."""

    action: str = Field(..., min_length=1, max_length=8)
    proto: str = Field(..., min_length=1, max_length=8)
    port: str = Field(..., min_length=1, max_length=16)
    source: str | None = Field(default=None, max_length=64)
    comment: str | None = Field(default=None, max_length=80)


@router.get("/firewall")
async def get_firewall(_: None = Depends(require_auth)):
    return firewall_ops.get_status()


@router.post("/firewall/rules")
async def post_firewall_rule(body: FirewallRuleBody, _: None = Depends(require_auth)):
    return firewall_ops.add_rule(
        action=body.action,
        proto=body.proto,
        port=body.port,
        source=body.source,
        comment=body.comment,
    )


@router.put("/firewall/rules/{num}")
async def put_firewall_rule(
    num: int,
    body: FirewallRuleBody,
    _: None = Depends(require_auth),
):
    return firewall_ops.replace_rule(
        num,
        action=body.action,
        proto=body.proto,
        port=body.port,
        source=body.source,
        comment=body.comment,
    )


@router.delete("/firewall/rules/{num}")
async def delete_firewall_rule(num: int, _: None = Depends(require_auth)):
    return firewall_ops.delete_rule(num)
