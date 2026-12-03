"""Background protocol apply jobs (live log for UI)."""

import contextvars
import json
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

_JOB_ID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


def jobs_dir(admin_dir: Path) -> Path:
    return admin_dir / "protocol-jobs"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_job_id(job_id: str) -> str:
    text = str(job_id or "").strip()
    if not _JOB_ID_RE.fullmatch(text):
        raise FileNotFoundError(job_id)
    return text


def _path(admin_dir: Path, job_id: str) -> Path:
    return jobs_dir(admin_dir) / f"{_safe_job_id(job_id)}.json"


def _write(admin_dir: Path, job: dict[str, Any]) -> dict[str, Any]:
    jobs_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    job["updated_at"] = _now()
    path = _path(admin_dir, job["id"])
    tmp = path.with_name(f"{path.stem}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_text(json.dumps(job, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return job


def create_job(admin_dir: Path, *, protocol: str, action: str) -> dict[str, Any]:
    job = {
        "id": str(uuid.uuid4()),
        "protocol": protocol,
        "action": action,
        "status": "running",
        "lines": [],
        "error": None,
        "created_at": _now(),
        "updated_at": _now(),
    }
    return _write(admin_dir, job)


def get_job(admin_dir: Path, job_id: str) -> dict[str, Any]:
    return json.loads(_path(admin_dir, job_id).read_text(encoding="utf-8"))


def append_line(admin_dir: Path, job_id: str, line: str) -> None:
    job = get_job(admin_dir, job_id)
    text = (line or "").strip()
    if not text:
        return
    lines = list(job.get("lines") or [])
    lines.append(text)
    job["lines"] = lines[-200:]
    _write(admin_dir, job)


def finish(admin_dir: Path, job_id: str, *, ok: bool, error: str | None = None) -> None:
    job = get_job(admin_dir, job_id)
    job["status"] = "ok" if ok else "error"
    job["error"] = error
    _write(admin_dir, job)


def recover_stale_jobs(admin_dir: Path) -> int:
    """Mark leftover running/pending jobs as error after tunnel-ops restart."""
    root = jobs_dir(admin_dir)
    if not root.is_dir():
        return 0
    fixed = 0
    for path in root.glob("*.json"):
        try:
            job = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if job.get("status") not in ("running", "pending"):
            continue
        job["status"] = "error"
        job["error"] = "interrupted (admin restarted)"
        lines = list(job.get("lines") or [])
        lines.append("FAIL (interrupted — admin restarted)")
        job["lines"] = lines[-200:]
        _write(admin_dir, job)
        fixed += 1
    return fixed


def run_in_background(fn: Callable[[], None]) -> None:
    threading.Thread(target=contextvars.copy_context().run, args=(fn,), daemon=True).start()
