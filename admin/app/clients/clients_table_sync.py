"""Sync Amnezia clientsTable.allowedIps with awg0.conf peer IPs.

CLI: python -m app.clients.clients_table_sync [--dry-run]
"""
import json
import re
import sys
from dataclasses import dataclass, field
from typing import Any

from app.i18n import t
from app.clients import clients_config as cc
from app.config.settings import settings

IP_RE = cc.IP_RE
VPN_SUBNET_PREFIX = cc.VPN_SUBNET_PREFIX
SERVER_RESERVED_IPS = frozenset({f"{VPN_SUBNET_PREFIX}254"})

_PEER_BLOCK_RE = re.compile(
    r"\[Peer\]\s*\nPublicKey\s*=\s*(\S+)\s*\n"
    r"PresharedKey\s*=\s*[^\n]+\n"
    r"AllowedIPs\s*=\s*(\d+\.\d+\.\d+\.\d+)/32",
    re.MULTILINE,
)


def is_invalid_allowed(allowed: str) -> bool:
    value = (allowed or "").strip()
    return not value or value.lower() in {"(none)", "none"}


def vpn_from_allowed(allowed: str) -> str:
    return cc._vpn_from_allowed(allowed)


def parse_awg0_peers(conf: str) -> list[tuple[str, str]]:
    """Return ordered (public_key, vpn_ip) from awg0.conf."""
    peers: list[tuple[str, str]] = []
    for match in _PEER_BLOCK_RE.finditer(conf or ""):
        pubkey = match.group(1).strip()
        ip = match.group(2).strip()
        if IP_RE.match(ip):
            peers.append((pubkey, ip))
    return peers


def next_free_ip(used: set[str]) -> str:
    reserved = set(used) | set(SERVER_RESERVED_IPS)
    return cc.next_free_vpn_ip(reserved)


def replace_peer_ip(conf: str, public_key: str, new_ip: str) -> str:
    # Сохраняем хвост AllowedIPs (LAN CIDR за пиром): только меняем /32.
    peer_re = re.compile(
        rf"(\[Peer\]\s*\nPublicKey\s*=\s*{re.escape(public_key)}\s*\n"
        rf"PresharedKey\s*=\s*[^\n]+\nAllowedIPs\s*=\s*)"
        rf"\d+\.\d+\.\d+\.\d+/32"
        rf"((?:\s*,\s*[^,\n]+)*)",
        re.MULTILINE,
    )
    updated, count = peer_re.subn(rf"\g<1>{new_ip}/32\2", conf, count=1)
    if count != 1:
        raise ValueError(t("err.peer_conf", prefix=public_key[:12]))
    return updated


@dataclass
class SyncChange:
    public_key: str
    old_ip: str
    new_ip: str
    reason: str


@dataclass
class SyncResult:
    conf: str
    table: list[dict[str, Any]]
    changes: list[SyncChange] = field(default_factory=list)
    table_updates: list[str] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        return bool(self.changes or self.table_updates)


def compute_sync(conf: str, table: list[dict[str, Any]]) -> SyncResult:
    """Deduplicate awg0.conf IPs and align clientsTable.allowedIps."""
    if not isinstance(table, list):
        table = []

    peers = parse_awg0_peers(conf)
    kept_ips: set[str] = set()
    peer_ips: dict[str, str] = {}
    pending: list[tuple[str, str]] = []

    for pubkey, ip in peers:
        if ip not in kept_ips:
            peer_ips[pubkey] = ip
            kept_ips.add(ip)
        else:
            pending.append((pubkey, ip))

    changes: list[SyncChange] = []
    updated_conf = conf
    for pubkey, old_ip in pending:
        new_ip = next_free_ip(kept_ips)
        peer_ips[pubkey] = new_ip
        kept_ips.add(new_ip)
        updated_conf = replace_peer_ip(updated_conf, pubkey, new_ip)
        changes.append(SyncChange(pubkey, old_ip, new_ip, "duplicate_ip"))

    table_updates: list[str] = []
    for row in table:
        if not isinstance(row, dict):
            continue
        pubkey = str(row.get("clientId", "")).strip()
        if not pubkey or pubkey not in peer_ips:
            continue
        user = row.get("userData")
        if not isinstance(user, dict):
            user = {}
            row["userData"] = user
        correct = f"{peer_ips[pubkey]}/32"
        current = str(user.get("allowedIps", "")).strip()
        if is_invalid_allowed(current) or vpn_from_allowed(current) != peer_ips[pubkey]:
            name = str(user.get("clientName", "")).strip() or pubkey[:12]
            table_updates.append(name)
            user["allowedIps"] = correct

    return SyncResult(conf=updated_conf, table=table, changes=changes, table_updates=table_updates)


def peer_names_by_id(table: list[dict[str, Any]]) -> dict[str, str]:
    names: dict[str, str] = {}
    for row in table:
        if not isinstance(row, dict):
            continue
        cid = str(row.get("clientId", "")).strip()
        ud = row.get("userData") if isinstance(row.get("userData"), dict) else {}
        name = str(ud.get("clientName", "")).strip()
        if cid and name:
            names[cid] = name
    return names


def format_sync_report(result: SyncResult, *, peer_names: dict[str, str] | None = None) -> str:
    names = peer_names or {}
    lines: list[str] = []
    for change in result.changes:
        label = names.get(change.public_key, change.public_key[:12] + "...")
        lines.append(
            f"conf: {label} {change.old_ip} -> {change.new_ip} ({change.reason})"
        )
        if change.reason == "duplicate_ip":
            lines.append(
                f"ACTION: {label} must use server IP {change.new_ip} — "
                f"re-export config from Amnezia (after 10s) or import native AWG config"
            )
    if result.table_updates:
        lines.append("table: updated allowedIps for " + ", ".join(result.table_updates))
    if not lines:
        return "ok: no changes"
    return "\n".join(lines)


AWG_CONF = "/opt/amnezia/awg/awg0.conf"


def _docker(args: list[str], *, input_text: str | None = None) -> str:
    """docker exec через host-agent (в контейнере tunnel-ops нет docker CLI)."""
    from app.infra import dockerutil

    container = settings.amnezia_container
    cmd = ["docker", "exec"]
    if input_text is not None:
        cmd.append("-i")
    cmd.extend([container, *args])
    r = dockerutil.run(cmd, input_text=input_text, timeout=30, check=False)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "docker exec failed").strip())
    return r.stdout


def _syncconf() -> None:
    from app.infra import dockerutil

    container = settings.amnezia_container
    script = f"awg syncconf awg0 <(awg-quick strip {AWG_CONF})"
    r = dockerutil.run(
        ["docker", "exec", container, "bash", "-lc", script],
        timeout=30,
        check=False,
    )
    if r.returncode != 0:
        raise RuntimeError(f"awg syncconf failed: {(r.stderr or r.stdout).strip()}")


def _apply_live(result: SyncResult) -> None:
    for change in result.changes:
        _docker(
            ["wg", "set", "awg0", "peer", change.public_key, "allowed-ips", f"{change.new_ip}/32"],
        )
    if result.changes:
        _syncconf()


def _write_if_changed(path: str, content: str) -> bool:
    from app.infra import dockerutil

    current = _docker(["cat", path])
    if current == content:
        return False
    r = dockerutil.run(
        ["docker", "exec", "-i", settings.amnezia_container, "tee", path],
        input_text=content,
        timeout=30,
        check=True,
    )
    return True


def run_sync(*, dry_run: bool = False) -> SyncResult:
    """Прочитать conf/table из amnezia-контейнера и при необходимости записать."""
    conf = _docker(["cat", AWG_CONF])
    raw = _docker(["cat", settings.amnezia_clients_table])
    table = json.loads(raw or "[]")
    result = compute_sync(conf, table)
    if dry_run or not result.changed:
        return result
    conf_written = _write_if_changed(AWG_CONF, result.conf)
    payload = json.dumps(result.table, indent=4, ensure_ascii=False) + "\n"
    table_written = _write_if_changed(settings.amnezia_clients_table, payload)
    if conf_written or result.changes:
        _apply_live(result)
    elif table_written:
        pass
    return result


def main(argv: list[str] | None = None) -> None:
    args = list(sys.argv[1:] if argv is None else argv)
    dry_run = "--dry-run" in args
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
