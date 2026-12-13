"""Persistent background job state for exit provision/delete."""

import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

LOG_TAIL_MAX = 200
INTERRUPTED = "interrupted by restart"


def jobs_dir(admin_dir: Path) -> Path:
    return admin_dir / "exit-jobs"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _path(admin_dir: Path, job_id: str) -> Path:
    return jobs_dir(admin_dir) / f"{job_id}.json"


def _read(admin_dir: Path, job_id: str) -> dict[str, Any]:
    path = _path(admin_dir, job_id)
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise FileNotFoundError(job_id)
    return data


def _write(admin_dir: Path, job: dict[str, Any]) -> dict[str, Any]:
    jobs_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    job["updated_at"] = _now()
    path = _path(admin_dir, job["id"])
    # Atomic: readers (UI poll) must never see a half-written file.
    tmp = path.with_name(f"{path.stem}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_text(json.dumps(job, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return job


def create_job(
    admin_dir: Path,
    *,
    type: str,
    exit_id: str,
    step_ids: list[tuple[str, str]],
) -> dict[str, Any]:
    job_id = str(uuid.uuid4())
    job = {
        "id": job_id,
        "type": type,
        "exit_id": exit_id,
        "status": "pending",
        "steps": [
            {"id": sid, "label": label, "status": "pending", "detail": ""}
            for sid, label in step_ids
        ],
        "log_tail": [],
        "error": None,
        "created_at": _now(),
        "updated_at": _now(),
    }
    return _write(admin_dir, job)


def get_job(admin_dir: Path, job_id: str) -> dict[str, Any]:
    return _read(admin_dir, job_id)


def set_step(
    admin_dir: Path,
    job_id: str,
    step_id: str,
    status: str,
    detail: str = "",
) -> dict[str, Any]:
    job = _read(admin_dir, job_id)
    if job["status"] == "pending":
        job["status"] = "running"
    for step in job["steps"]:
        if step["id"] == step_id:
            step["status"] = status
            if detail:
                step["detail"] = detail
            break
    else:
        raise KeyError(step_id)
    return _write(admin_dir, job)


def append_log(admin_dir: Path, job_id: str, line: str) -> dict[str, Any]:
    job = _read(admin_dir, job_id)
    job.setdefault("log_tail", []).append(str(line)[:500])
    job["log_tail"] = job["log_tail"][-LOG_TAIL_MAX:]
    return _write(admin_dir, job)



def patch_job(admin_dir: Path, job_id: str, **fields: Any) -> dict[str, Any]:
    job = _read(admin_dir, job_id)
    for k, v in fields.items():
        job[k] = v
    return _write(admin_dir, job)

def finish_job(admin_dir: Path, job_id: str, *, ok: bool, error: str | None = None) -> dict[str, Any]:
    job = _read(admin_dir, job_id)
    job["status"] = "done" if ok else "error"
    job["error"] = None if ok else (error or "failed")
    return _write(admin_dir, job)


def find_active_job_for_exit(admin_dir: Path, exit_id: str) -> dict[str, Any] | None:
    d = jobs_dir(admin_dir)
    if not d.exists():
        return None
    latest = None
    for path in d.glob("*.json"):
        try:
            job = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        if job.get("exit_id") != exit_id:
            continue
        if job.get("status") not in ("pending", "running"):
            continue
        latest = job
    return latest

def reconcile_stale_jobs(admin_dir: Path) -> int:
    """Mark pending/running jobs as error (a restart killed their worker thread).

    Only call before any job is started in this process; idempotent since it
    touches only pending/running jobs. Returns the number of jobs changed.
    """
    d = jobs_dir(admin_dir)
    if not d.exists():
        return 0
    changed = 0
    for path in d.glob("*.json"):
        try:
            job = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        if not isinstance(job, dict) or job.get("status") not in ("pending", "running"):
            continue
        for step in job.get("steps", []):
            if step.get("status") == "running":
                step["status"] = "error"
                step["detail"] = INTERRUPTED
        job["status"] = "error"
        job["error"] = INTERRUPTED
        _write(admin_dir, job)
        changed += 1
    return changed
