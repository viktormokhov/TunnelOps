"""Admin credentials stored in writable sing-box admin dir."""
import json
from datetime import datetime, timezone
from pathlib import Path

from app.config.settings import settings
from app.i18n import t

CREDENTIALS_FILE_NAME = "credentials.json"


def credentials_file() -> Path:
    return Path(settings.sing_box_dir) / "admin" / CREDENTIALS_FILE_NAME


def get_admin_password() -> str:
    path = credentials_file()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            pwd = str(data.get("admin_password", "")).strip()
            if pwd:
                return pwd
        except (json.JSONDecodeError, OSError):
            pass
    return settings.admin_password


def verify_password(password: str) -> bool:
    return password == get_admin_password()


def change_password(current: str, new_password: str) -> dict:
    current = (current or "").strip()
    new_password = (new_password or "").strip()
    if not verify_password(current):
        return {"ok": False, "error": t("account.bad_current")}
    if len(new_password) < 8:
        return {"ok": False, "error": t("account.password_min")}
    if new_password == current:
        return {"ok": False, "error": t("account.password_same")}

    path = credentials_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "admin_password": new_password,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    path.chmod(0o600)
    return {"ok": True, "message": t("account.password_changed")}