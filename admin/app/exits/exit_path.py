"""Enter→exit latency and optional throughput probes."""

import json
import re
import statistics
import time
from pathlib import Path
from typing import Any

from app.config.settings import settings
from app.exits import exit_tunnel as et
from app.routing import routing_config as rc

_RTT_RE = re.compile(
    r"rtt min/avg/max/(?:mdev|stddev) = "
    r"([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+) ms",
    re.I,
)
_IFACE_RE = re.compile(r"^[a-z][a-z0-9_-]{1,40}$")
_OUTBOUND_TAG_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9._-]{0,63}$")
_UP_URL = "https://speed.cloudflare.com/__up"
_SIZE_MB_ALLOWED = (5, 10, 25, 50, 100)
_DEFAULT_SIZE_MB = 5
_VLESS_SOCKS_PORT = 17991
_VLESS_SOCKS_CFG = "/tmp/to-speedtest-socks.json"


def clamp_size_mb(raw: Any) -> int:
    """Разрешённые размеры зонда, МБ."""
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return _DEFAULT_SIZE_MB
    return n if n in _SIZE_MB_ALLOWED else _DEFAULT_SIZE_MB


def _down_url(size_mb: int) -> str:
    # Cloudflare __down отдаёт 403 на ровно 100_000_000; 99_999_999 — ок.
    nbytes = min(max(1, size_mb) * 1_000_000, 99_999_999)
    return f"https://speed.cloudflare.com/__down?bytes={nbytes}"


def _clash_delay_ms(tag: str, *, timeout_ms: int = 4000) -> float | None:
    """One Clash API delay sample for outbound tag; None if unreachable."""
    import urllib.error
    import urllib.parse
    import urllib.request

    tag = (tag or "").strip()
    base = (settings.clash_api_url or "").rstrip("/")
    secret = (settings.clash_api_secret or "").strip()
    if not tag or not base:
        return None
    q = urllib.parse.urlencode(
        {"timeout": int(timeout_ms), "url": "http://www.gstatic.com/generate_204"}
    )
    url = f"{base}/proxies/{urllib.parse.quote(tag)}/delay?{q}"
    headers = {"Authorization": f"Bearer {secret}"} if secret else {}
    try:
        with urllib.request.urlopen(
            urllib.request.Request(url, headers=headers),
            timeout=max(2.0, timeout_ms / 1000.0 + 1.5),
        ) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError):
        return None
    try:
        data = json.loads(raw) if raw else {}
    except json.JSONDecodeError:
        return None
    delay = data.get("delay")
    if isinstance(delay, (int, float)) and delay > 0:
        return float(delay)
    return None


def _bytes_per_sec_to_mbps(raw: str) -> float | None:
    try:
        bps = float((raw or "").strip().splitlines()[-1])
    except (TypeError, ValueError, IndexError):
        return None
    if bps <= 0:
        return None
    return round(bps * 8 / 1_000_000, 1)


def _ping_stats(interface: str | None = None, *, count: int = 5) -> dict[str, Any]:
    target = settings.tunnel_probe_target or "1.1.1.1"
    cmd = ["ping", "-c", str(count), "-W", "2"]
    if interface:
        if not _IFACE_RE.fullmatch(interface):
            return {"ok": False, "method": "ping", "error": "bad iface"}
        cmd.extend(["-I", interface])
    cmd.append(target)
    r = et._docker_exec(cmd, timeout=max(15, count * 3))
    out = (r.stdout or "") + (r.stderr or "")
    m = _RTT_RE.search(out)
    if not m:
        return {
            "ok": False,
            "method": "ping",
            "error": "no rtt" if r.returncode else "parse failed",
        }
    mn, avg, mx, jitter = (float(m.group(i)) for i in range(1, 5))
    return {
        "ok": True,
        "method": "ping",
        "target": target,
        "samples": count,
        "latency_ms": int(round(avg)),
        "jitter_ms": int(round(jitter)),
        "min_ms": int(round(mn)),
        "max_ms": int(round(mx)),
    }


def _clash_stats(tag: str, *, samples: int = 5) -> dict[str, Any]:
    delays: list[float] = []
    for _ in range(max(1, samples)):
        d = _clash_delay_ms(tag)
        if d is not None:
            delays.append(d)
        time.sleep(0.12)
    if not delays:
        return {"ok": False, "method": "clash", "error": "no delay samples", "samples": 0}
    avg = statistics.fmean(delays)
    jitter = statistics.pstdev(delays) if len(delays) > 1 else 0.0
    return {
        "ok": True,
        "method": "clash",
        "samples": len(delays),
        "latency_ms": int(round(avg)),
        "jitter_ms": int(round(jitter)),
        "min_ms": int(round(min(delays))),
        "max_ms": int(round(max(delays))),
    }


def _load_outbound(tag: str) -> dict[str, Any] | None:
    """Outbound из live config.json по tag."""
    tag = (tag or "").strip()
    if not _OUTBOUND_TAG_RE.fullmatch(tag):
        return None
    path = Path(settings.sing_box_dir) / "config.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    for item in data.get("outbounds") or []:
        if isinstance(item, dict) and str(item.get("tag") or "") == tag:
            return dict(item)
    return None


def _sb_exec(args: list[str], *, input_text: str | None = None, timeout: int = 60):
    """docker exec в sing-box-router (общий netns с amnezia)."""
    cmd = ["docker", "exec"]
    if input_text is not None:
        cmd.append("-i")
    cmd.append(settings.docker_container)
    cmd.extend(args)
    return et._run(cmd, input_text=input_text, timeout=timeout)


def _stop_vless_socks() -> None:
    _sb_exec(
        ["sh", "-c", f"pkill -f '{_VLESS_SOCKS_CFG}' 2>/dev/null || true"],
        timeout=10,
    )


def _start_vless_socks(outbound: dict[str, Any]) -> str | None:
    """Эфемерный SOCKS→outbound на 127.0.0.1; None если поднялся."""
    tag = str(outbound.get("tag") or "")
    if not _OUTBOUND_TAG_RE.fullmatch(tag):
        return "bad outbound tag"
    cfg = {
        "log": {"level": "warn"},
        "inbounds": [
            {
                "type": "socks",
                "tag": "speed-in",
                "listen": "127.0.0.1",
                "listen_port": _VLESS_SOCKS_PORT,
            },
        ],
        "outbounds": [outbound, {"type": "direct", "tag": "direct"}],
        "route": {"final": tag},
    }
    _stop_vless_socks()
    payload = json.dumps(cfg, ensure_ascii=False) + "\n"
    wrote = _sb_exec(
        ["tee", _VLESS_SOCKS_CFG],
        input_text=payload,
        timeout=15,
    )
    if wrote.returncode != 0:
        return "write socks cfg failed"
    started = _sb_exec(
        [
            "sh",
            "-c",
            f"nohup /opt/sing-box/sing-box run -c {_VLESS_SOCKS_CFG} "
            f">/tmp/to-speedtest-socks.log 2>&1 & sleep 0.7; "
            f"ss -lnt 2>/dev/null | grep -q ':{_VLESS_SOCKS_PORT} ' "
            f"|| (cat /tmp/to-speedtest-socks.log; exit 1)",
        ],
        timeout=20,
    )
    if started.returncode != 0:
        return (started.stderr or started.stdout or "socks start failed")[:240]
    return None


def _throughput_via_outbound(tag: str, *, size_mb: int = _DEFAULT_SIZE_MB) -> dict[str, Any]:
    """Mbps через VLESS/другой outbound: эфемерный SOCKS в sing-box-router + curl в amnezia."""
    size_mb = clamp_size_mb(size_mb)
    outbound = _load_outbound(tag)
    if not outbound:
        return {
            "download_mbps": None,
            "upload_mbps": None,
            "throughput_error": "outbound missing",
            "size_mb": size_mb,
        }
    err = _start_vless_socks(outbound)
    if err:
        return {
            "download_mbps": None,
            "upload_mbps": None,
            "throughput_error": err,
            "size_mb": size_mb,
        }
    curl_t = max(25, size_mb * 4)
    docker_t = curl_t + 30
    down_url = _down_url(size_mb)
    proxy = f"127.0.0.1:{_VLESS_SOCKS_PORT}"
    try:
        down_cmd = (
            "curl -fsS --socks5-hostname \"$1\" --max-time \"$3\" -o /dev/null "
            "-w '%{speed_download}' \"$2\" 2>/dev/null || echo 0"
        )
        up_cmd = (
            "dd if=/dev/zero bs=1M count=\"$3\" 2>/dev/null | "
            "curl -fsS --socks5-hostname \"$1\" --max-time \"$4\" -o /dev/null "
            "-w '%{speed_upload}' -X POST --data-binary @- \"$2\" 2>/dev/null || echo 0"
        )
        down = et._docker_exec(
            ["sh", "-c", down_cmd, "sh", proxy, down_url, str(curl_t)],
            timeout=docker_t,
        )
        up = et._docker_exec(
            ["sh", "-c", up_cmd, "sh", proxy, _UP_URL, str(size_mb), str(curl_t)],
            timeout=docker_t,
        )
        return {
            "download_mbps": _bytes_per_sec_to_mbps(down.stdout or ""),
            "upload_mbps": _bytes_per_sec_to_mbps(up.stdout or ""),
            "size_mb": size_mb,
        }
    finally:
        _stop_vless_socks()


def _throughput_via_iface(
    interface: str | None = None,
    *,
    size_mb: int = _DEFAULT_SIZE_MB,
) -> dict[str, Any]:
    """Download/upload Mbps via Cloudflare; bind iface when set (exit), else default route (direct)."""
    size_mb = clamp_size_mb(size_mb)
    if interface is not None and not _IFACE_RE.fullmatch(interface):
        return {"download_mbps": None, "upload_mbps": None, "throughput_error": "bad iface"}
    curl_t = max(25, size_mb * 4)
    docker_t = curl_t + 30
    down_url = _down_url(size_mb)
    # bs=1M count=N — size_mb уже из allowlist.
    if interface:
        down_cmd = (
            "curl -fsS --interface \"$1\" --max-time \"$3\" -o /dev/null "
            "-w '%{speed_download}' \"$2\" 2>/dev/null || echo 0"
        )
        up_cmd = (
            "dd if=/dev/zero bs=1M count=\"$3\" 2>/dev/null | "
            "curl -fsS --interface \"$1\" --max-time \"$4\" -o /dev/null "
            "-w '%{speed_upload}' -X POST --data-binary @- \"$2\" 2>/dev/null || echo 0"
        )
        down_argv = ["sh", "-c", down_cmd, "sh", interface, down_url, str(curl_t)]
        up_argv = [
            "sh", "-c", up_cmd, "sh", interface, _UP_URL, str(size_mb), str(curl_t),
        ]
    else:
        down_cmd = (
            "curl -fsS --max-time \"$2\" -o /dev/null "
            "-w '%{speed_download}' \"$1\" 2>/dev/null || echo 0"
        )
        up_cmd = (
            "dd if=/dev/zero bs=1M count=\"$2\" 2>/dev/null | "
            "curl -fsS --max-time \"$3\" -o /dev/null "
            "-w '%{speed_upload}' -X POST --data-binary @- \"$1\" 2>/dev/null || echo 0"
        )
        down_argv = ["sh", "-c", down_cmd, "sh", down_url, str(curl_t)]
        up_argv = ["sh", "-c", up_cmd, "sh", _UP_URL, str(size_mb), str(curl_t)]
    down = et._docker_exec(down_argv, timeout=docker_t)
    up = et._docker_exec(up_argv, timeout=docker_t)
    return {
        "download_mbps": _bytes_per_sec_to_mbps(down.stdout or ""),
        "upload_mbps": _bytes_per_sec_to_mbps(up.stdout or ""),
        "size_mb": size_mb,
    }


def path_check_direct(
    *,
    throughput: bool = True,
    size_mb: int = _DEFAULT_SIZE_MB,
) -> dict[str, Any]:
    """Ping + Mbps via enter default route (no exit tunnel)."""
    size_mb = clamp_size_mb(size_mb)
    base: dict[str, Any] = {
        "exit_id": "direct",
        "label": "Direct",
        "protocol": "direct",
        "outbound": "direct",
        "download_mbps": None,
        "upload_mbps": None,
        "size_mb": size_mb,
        "ping_target": settings.tunnel_probe_target or "1.1.1.1",
        "speed_host": "speed.cloudflare.com",
    }
    clash = _clash_stats("direct")
    if not clash.get("ok"):
        clash = _clash_stats("DIRECT")
    stats = clash if clash.get("ok") else _ping_stats(None)
    out = {**base, **stats}
    if throughput and out.get("ok"):
        out.update(_throughput_via_iface(None, size_mb=size_mb))
    return out


def path_check_exit(
    admin_dir: Path,
    exit_id: str,
    *,
    throughput: bool = True,
    size_mb: int = _DEFAULT_SIZE_MB,
) -> dict[str, Any]:
    """Latency/jitter (+ optional Mbps) for one exit or direct."""
    size_mb = clamp_size_mb(size_mb)
    exit_id = (exit_id or "").strip().lower()
    if exit_id == "direct":
        return path_check_direct(throughput=throughput, size_mb=size_mb)
    routing = rc.read_routing(admin_dir)
    exits = rc.merged_exits(routing)
    spec = exits.get(exit_id)
    if not spec:
        return {"ok": False, "exit_id": exit_id, "error": "unknown exit"}
    proto = str(spec.get("protocol") or "awg").lower()
    outbound = str(spec.get("outbound") or "")
    label = str(spec.get("label") or exit_id)
    base: dict[str, Any] = {
        "exit_id": exit_id,
        "label": label,
        "protocol": proto,
        "outbound": outbound,
        "download_mbps": None,
        "upload_mbps": None,
        "size_mb": size_mb,
        "ping_target": settings.tunnel_probe_target or "1.1.1.1",
        "speed_host": "speed.cloudflare.com",
    }

    iface = str(spec.get("interface") or "").strip()
    if proto == "vless-reality":
        stats = _clash_stats(outbound)
        out = {**base, **stats}
        if throughput and out.get("ok") and outbound:
            out.update(_throughput_via_outbound(outbound, size_mb=size_mb))
        return out

    if not iface:
        return {**base, "ok": False, "error": "no interface"}

    clash = _clash_stats(outbound) if outbound else {"ok": False}
    stats = clash if clash.get("ok") else _ping_stats(iface)
    out = {**base, **stats}
    if throughput and out.get("ok"):
        out.update(_throughput_via_iface(iface, size_mb=size_mb))
    return out


def path_check_all(admin_dir: Path, *, throughput: bool = False) -> dict[str, Any]:
    """Probe used exits (latency by default; throughput is slow — opt-in)."""
    routing = rc.read_routing(admin_dir)
    used = rc.used_outbounds_for_routing(routing)
    items: list[dict[str, Any]] = []
    for exit_id, spec in rc.merged_exits(routing).items():
        outbound = str(spec.get("outbound") or "")
        if used and outbound not in used and exit_id != routing.get("default_exit"):
            continue
        items.append(path_check_exit(admin_dir, exit_id, throughput=throughput))
    if not items:
        for exit_id in rc.merged_exits(routing):
            items.append(path_check_exit(admin_dir, exit_id, throughput=throughput))
    return {"ok": True, "items": items}
