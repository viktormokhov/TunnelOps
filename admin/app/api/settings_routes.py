"""Настройки: протоколы, ACL, LLM, пароль, backup, apply."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from app import auth
from app import services
from app.api.deps import require_auth
from app.i18n import t

router = APIRouter(prefix="/api", tags=["settings"])


@router.get("/settings/access-policy")
async def get_access_policy(_: None = Depends(require_auth)):
    return {"policy": services.get_access_policy()}


@router.put("/settings/access-policy")
async def put_access_policy(body: dict, _: None = Depends(require_auth)):
    return services.save_access_policy(body)


@router.get("/settings/protocols")
async def get_protocols(_: None = Depends(require_auth)):
    return services.get_protocols()


@router.put("/settings/protocols")
async def put_protocols(body: dict, _: None = Depends(require_auth)):
    try:
        return services.save_protocols(body)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/settings/protocols/jobs/{job_id}")
async def get_protocol_job(job_id: str, _: None = Depends(require_auth)):
    try:
        return services.get_protocol_job(job_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=t("err.job_not_found")) from None


@router.get("/settings/llm")
async def get_llm_settings(_: None = Depends(require_auth)):
    return services.get_llm_settings()


@router.put("/settings/llm")
async def put_llm_settings(body: dict, _: None = Depends(require_auth)):
    return services.save_llm_settings(body)


@router.post("/settings/llm/test")
async def test_llm_settings(_: None = Depends(require_auth)):
    return services.test_llm_settings()


@router.get("/settings/telegram")
async def get_telegram_settings(_: None = Depends(require_auth)):
    return services.get_telegram_settings()


@router.put("/settings/telegram")
async def put_telegram_settings(body: dict, _: None = Depends(require_auth)):
    return services.save_telegram_settings(body or {})


@router.post("/settings/telegram/test")
async def test_telegram_settings(_: None = Depends(require_auth)):
    return services.test_telegram_settings()


@router.post("/settings/telegram/pairing")
async def create_telegram_pairing(_: None = Depends(require_auth)):
    return services.create_telegram_pairing()


@router.delete("/settings/telegram/chats/{chat_id}")
async def delete_telegram_chat(chat_id: str, _: None = Depends(require_auth)):
    return services.remove_telegram_chat(chat_id)


@router.post("/settings/password")
async def change_password(body: dict, _: None = Depends(require_auth)):
    return auth.change_password(
        str(body.get("current_password", "")),
        str(body.get("new_password", "")),
    )


@router.post("/settings/apply")
async def settings_apply(_: None = Depends(require_auth)):
    return services.apply_changes()


@router.post("/apply")
async def apply(_: None = Depends(require_auth)):
    return services.apply_changes()


@router.get("/settings/backup")
async def settings_backup(_: None = Depends(require_auth)):
    payload = services.export_backup()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    return JSONResponse(
        payload,
        headers={"Content-Disposition": f'attachment; filename="tunnelops-backup-{stamp}.json"'},
    )


@router.post("/settings/restore")
async def settings_restore(body: dict, _: None = Depends(require_auth)):
    try:
        return services.import_backup(body)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(500, str(exc)) from exc
