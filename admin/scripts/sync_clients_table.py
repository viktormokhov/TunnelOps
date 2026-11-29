#!/usr/bin/env python3
"""Sync Amnezia clientsTable with awg0.conf (fix missing IPs and duplicates)."""

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.clients.clients_table_sync import (  # noqa: E402
    SyncResult,
    compute_sync,
    format_sync_report,
    peer_names_by_id,
)
from app.config.settings import settings  # noqa: E402

AWG_CONF = "/opt/amnezia/awg/awg0.conf"
CONTAINER = settings.amnezia_container
CLIENTS_TABLE = settings.amnezia_clients_table


def docker(args: list[str], *, input_text: str | None = None) -> str:
    base = ["docker", "exec", "-i", CONTAINER] if input_text is not None else ["docker", "exec", CONTAINER]
    r = subprocess.run(
        base + args,
        input=input_text,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "docker exec failed").strip())
    return r.stdout


def syncconf() -> None:
    script = f"awg syncconf awg0 <(awg-quick strip {AWG_CONF})"
    r = subprocess.run(
        ["docker", "exec", CONTAINER, "bash", "-lc", script],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"awg syncconf failed: {(r.stderr or r.stdout).strip()}")


def apply_live(result: SyncResult) -> None:
    for change in result.changes:
        docker(["wg", "set", "awg0", "peer", change.public_key, "allowed-ips", f"{change.new_ip}/32"])
    if result.changes:
        syncconf()


def write_if_changed(path: str, content: str) -> bool:
    current = docker(["cat", path])
    if current == content:
        return False
    subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "tee", path],
        input=content,
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return True


def run_sync(*, dry_run: bool = False) -> SyncResult:
    conf = docker(["cat", AWG_CONF])
    raw = docker(["cat", CLIENTS_TABLE])
    table = json.loads(raw or "[]")
    result = compute_sync(conf, table)

    if dry_run or not result.changed:
        return result

    conf_written = write_if_changed(AWG_CONF, result.conf)
    payload = json.dumps(result.table, indent=4, ensure_ascii=False) + "\n"
    table_written = write_if_changed(CLIENTS_TABLE, payload)

    if conf_written or result.changes:
        apply_live(result)
    elif table_written:
        pass

    return result


def main() -> None:
    dry_run = "--dry-run" in sys.argv
    try:
        result = run_sync(dry_run=dry_run)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc

    print(format_sync_report(result, peer_names=peer_names_by_id(result.table)))
    if dry_run and result.changed:
        print("(dry-run: no files written)")


if __name__ == "__main__":
    main()