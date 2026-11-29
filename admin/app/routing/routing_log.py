"""Persistent routing event log with rotation and archival."""

import gzip
import json
import shutil
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

LOG_DIR_NAME = "routing-log"
STATE_FILE = "routing-log-state.json"
RETENTION_DAYS = 45
GZIP_AFTER_DAYS = 7
MAX_DAY_BYTES = 12 * 1024 * 1024
MAX_TOTAL_BYTES = 200 * 1024 * 1024


def log_dir(admin_dir: Path) -> Path:
    return admin_dir / LOG_DIR_NAME


def state_path(admin_dir: Path) -> Path:
    return admin_dir / STATE_FILE


def day_file(admin_dir: Path, day: date) -> Path:
    return log_dir(admin_dir) / f"{day.isoformat()}.jsonl"


def gz_day_file(admin_dir: Path, day: date) -> Path:
    return day_file(admin_dir, day).with_suffix(".jsonl.gz")


def _load_state(admin_dir: Path) -> dict[str, Any]:
    path = state_path(admin_dir)
    if not path.exists():
        return {"last_ingest": None, "seen_keys": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"last_ingest": None, "seen_keys": []}
    if not isinstance(data, dict):
        return {"last_ingest": None, "seen_keys": []}
    data.setdefault("seen_keys", [])
    return data


def _save_state(admin_dir: Path, data: dict[str, Any]) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    seen = data.get("seen_keys") or []
    data["seen_keys"] = seen[-8000:]
    state_path(admin_dir).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def _event_key(event: dict[str, Any]) -> str:
    return "|".join([
        str(event.get("time", "")),
        str(event.get("source_raw", "")),
        str(event.get("destination", "")),
        str(event.get("route", "")),
    ])


def _parse_event_day(event: dict[str, Any]) -> date | None:
    raw = str(event.get("time", "")).strip()
    if len(raw) < 10:
        return None
    try:
        return datetime.strptime(raw[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _append_events(admin_dir: Path, events: list[dict[str, Any]], state: dict[str, Any]) -> int:
    if not events:
        return 0
    log_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    seen = set(state.get("seen_keys") or [])
    added = 0
    by_day: dict[date, list[dict[str, Any]]] = {}
    for event in events:
        key = _event_key(event)
        if key in seen:
            continue
        day = _parse_event_day(event)
        if not day:
            continue
        seen.add(key)
        by_day.setdefault(day, []).append(event)
        added += 1

    for day, rows in by_day.items():
        path = day_file(admin_dir, day)
        with path.open("a", encoding="utf-8") as fh:
            for row in rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        _trim_day_file(path)

    state["seen_keys"] = list(seen)[-8000:]
    state["last_ingest"] = datetime.now(timezone.utc).isoformat()
    _save_state(admin_dir, state)
    return added


def _trim_day_file(path: Path) -> None:
    if not path.exists() or path.stat().st_size <= MAX_DAY_BYTES:
        return
    lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    keep = lines[-20000:]
    path.write_text("\n".join(keep) + ("\n" if keep else ""), encoding="utf-8")


def _event_sort_key(event: dict[str, Any]) -> float | str:
    raw = event.get("time_sort")
    if isinstance(raw, (int, float)):
        return float(raw)
    return str(event.get("time", ""))


def sort_events_desc(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(events, key=_event_sort_key, reverse=True)


def merge_event_lists(*lists: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_key: dict[str, dict[str, Any]] = {}
    for events in lists:
        for event in events:
            by_key[_event_key(event)] = event
    return sort_events_desc(list(by_key.values()))


def _read_day_file(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    opener = gzip.open if path.suffix == ".gz" else open
    mode = "rt" if path.suffix == ".gz" else "r"
    events: list[dict[str, Any]] = []
    try:
        with opener(path, mode, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
    except OSError:
        return []
    return events


def read_day_events(admin_dir: Path, day: date) -> list[dict[str, Any]]:
    plain = day_file(admin_dir, day)
    gz = gz_day_file(admin_dir, day)
    if gz.exists():
        return sort_events_desc(_read_day_file(gz))
    return sort_events_desc(_read_day_file(plain))




def ingest_events(admin_dir: Path, events: list[dict[str, Any]]) -> int:
    state = _load_state(admin_dir)
    return _append_events(admin_dir, events, state)


def merge_day_events(
    admin_dir: Path,
    day: date,
    live_events: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    ingest_events(admin_dir, live_events)
    stored = read_day_events(admin_dir, day)
    if not stored:
        return live_events
    by_key: dict[str, dict[str, Any]] = {}
    for event in stored + live_events:
        by_key[_event_key(event)] = event
    return sort_events_desc(list(by_key.values()))


def _dir_size(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for item in path.iterdir():
        if item.is_file():
            total += item.stat().st_size
    return total


def _gzip_old_files(admin_dir: Path, today: date) -> None:
    cutoff = today - timedelta(days=GZIP_AFTER_DAYS)
    for path in sorted(log_dir(admin_dir).glob("*.jsonl")):
        try:
            day = datetime.strptime(path.stem, "%Y-%m-%d").date()
        except ValueError:
            continue
        if day >= cutoff:
            continue
        gz_path = path.with_suffix(".jsonl.gz")
        if gz_path.exists():
            path.unlink(missing_ok=True)
            continue
        with path.open("rb") as src, gzip.open(gz_path, "wb") as dst:
            shutil.copyfileobj(src, dst)
        path.unlink(missing_ok=True)


def _delete_expired(admin_dir: Path, today: date) -> None:
    cutoff = today - timedelta(days=RETENTION_DAYS)
    for pattern in ("*.jsonl", "*.jsonl.gz"):
        for path in log_dir(admin_dir).glob(pattern):
            try:
                stem = path.name.replace(".jsonl.gz", "").replace(".jsonl", "")
                day = datetime.strptime(stem, "%Y-%m-%d").date()
            except ValueError:
                continue
            if day < cutoff:
                path.unlink(missing_ok=True)


def _enforce_total_size(admin_dir: Path) -> None:
    root = log_dir(admin_dir)
    while _dir_size(root) > MAX_TOTAL_BYTES:
        files = sorted(
            [p for p in root.iterdir() if p.is_file()],
            key=lambda p: p.stat().st_mtime,
        )
        if not files:
            break
        files[0].unlink(missing_ok=True)


def maintain(admin_dir: Path) -> None:
    admin_dir.mkdir(parents=True, exist_ok=True)
    log_dir(admin_dir).mkdir(parents=True, exist_ok=True)
    today = date.today()
    _gzip_old_files(admin_dir, today)
    _delete_expired(admin_dir, today)
    _enforce_total_size(admin_dir)