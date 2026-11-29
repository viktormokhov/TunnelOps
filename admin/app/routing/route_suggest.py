"""Gather DNS/admin/history candidates; optional LLM refine for client route packs."""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from app.config.settings import settings


_SO_BINDTODEVICE = 25
_LLM_IFACE = b"awg-exit\0"


def humanize_llm_error(raw: str) -> str:
    text = (raw or "").strip()
    low = text.lower()
    if "access denied by security policy" in low:
        return (
            "Провайдер LLM отклонил запрос по политике безопасности "
            "(часто из‑за региона сервера). Запросы к LLM идут через выходную ноду — "
            "проверьте туннель exit."
        )
    if "401" in low or "unauthorized" in low or "invalid api" in low:
        if "openrouter" in low and "sk-or-" in low:
            return "Неверный API key: для OpenRouter нужен ключ вида sk-or-…"
        return "Неверный API key LLM"
    if "429" in low or "rate limit" in low:
        return "Лимит запросов LLM — подождите и повторите"
    if "timed out" in low or "timeout" in low:
        return "Таймаут ответа LLM"
    m = re.search(r'"error"\s*:\s*"([^"]+)"', text)
    if m:
        return f"LLM: {m.group(1)}"
    if text.startswith("HTTP "):
        return f"LLM: {text.split(chr(10), 1)[0][:120]}"
    return f"LLM: {text[:160]}" if text else "LLM: неизвестная ошибка"


class _ExitHTTPSConnection(http.client.HTTPSConnection):
    def connect(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if self.timeout is not None:
            sock.settimeout(self.timeout)
        try:
            sock.setsockopt(socket.SOL_SOCKET, _SO_BINDTODEVICE, _LLM_IFACE)
        except OSError:
            pass
        sock.connect((self.host, self.port if self.port is not None else 443))
        context = self._context or ssl.create_default_context()
        self.sock = context.wrap_socket(sock, server_hostname=self.host)


class _ExitHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_ExitHTTPSConnection, req, context=self._context)


def _llm_urlopen(req: urllib.request.Request, timeout: int):
    opener = urllib.request.build_opener(_ExitHTTPSHandler())
    return opener.open(req, timeout=timeout)



_HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")


def normalize_seed(seed: str) -> str:
    raw = (seed or "").strip()
    if not raw:
        raise ValueError("seed is required")
    if "://" not in raw:
        raw = "http://" + raw
    host = (urlparse(raw).hostname or "").strip().lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]
    if not host or " " in host or not _HOST_RE.match(host) or "." not in host:
        raise ValueError("invalid seed")
    return host


def _base_domain(host: str) -> str:
    parts = host.split(".")
    if len(parts) >= 2:
        return ".".join(parts[-2:])
    return host


def _related(host: str, seed: str) -> bool:
    host = host.lower().rstrip(".")
    seed = seed.lower()
    if host == seed or host.endswith("." + seed):
        return True
    return _base_domain(host) == _base_domain(seed)


def _default_dns_lookup(host: str) -> dict[str, list[str]]:
    addrs: list[str] = []
    try:
        for info in socket.getaddrinfo(host, None):
            ip = info[4][0]
            if ip and ip not in addrs:
                addrs.append(ip)
    except OSError:
        pass
    # ponytail: no dnspython CNAME follow; getaddrinfo aliases only
    return {"cnames": [], "addrs": addrs}


def _cluster_cidrs(addrs: list[str]) -> list[str]:
    nets: dict[str, set[str]] = {}
    for raw in addrs:
        try:
            ip = ipaddress.ip_address(raw)
        except ValueError:
            continue
        if ip.version != 4:
            continue
        net = str(ipaddress.ip_network(f"{ip}/24", strict=False))
        nets.setdefault(net, set()).add(str(ip))
    return sorted(net for net, members in nets.items() if len(members) >= 2)


def gather_candidates(
    *,
    seed: str,
    vpn_ip: str,
    admin_dir: Path,
    dns_lookup: Callable[[str], dict[str, list[str]]] | None = None,
    history_hosts: list[str] | None = None,
    known_domains: list[str] | None = None,
) -> dict[str, Any]:
    seed = normalize_seed(seed)
    lookup = dns_lookup or _default_dns_lookup
    warnings: list[str] = []
    domains: list[str] = [seed]
    addrs: list[str] = []

    try:
        dns = lookup(seed)
    except Exception as exc:  # noqa: BLE001
        warnings.append(f"dns: {exc}")
        dns = {"cnames": [], "addrs": []}

    for cname in dns.get("cnames") or []:
        cname = str(cname).strip().lower().rstrip(".")
        if cname and cname not in domains:
            domains.append(cname)
    addrs.extend(dns.get("addrs") or [])

    for host in history_hosts or []:
        host = str(host).strip().lower().rstrip(".")
        if host and _related(host, seed) and host not in domains:
            domains.append(host)

    for host in known_domains or []:
        host = str(host).strip().lower().rstrip(".")
        if host and _related(host, seed) and host not in domains:
            domains.append(host)

    cidrs = _cluster_cidrs(addrs)
    return {
        "seed": seed,
        "vpn_ip": vpn_ip,
        "domains": domains,
        "cidrs": cidrs,
        "warnings": warnings,
        "facts": {"addrs": addrs, "dns": dns},
    }


def parse_llm_route_json(
    text: str,
    *,
    allowed_domains: set[str] | None = None,
    allowed_cidrs: set[str] | None = None,
) -> dict[str, Any]:
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    data = json.loads(raw)
    domains = [str(d).strip().lower().rstrip(".") for d in (data.get("domains") or [])]
    cidrs = [str(c).strip() for c in (data.get("cidrs") or [])]
    if allowed_domains is not None:
        domains = [d for d in domains if d in allowed_domains]
    if allowed_cidrs is not None:
        cidrs = [c for c in cidrs if c in allowed_cidrs]
    notes = str(data.get("notes") or "")
    return {"domains": domains, "cidrs": cidrs, "notes": notes}


def _llm_message_text(message: dict[str, Any]) -> str:
    content = message.get("content")
    if isinstance(content, str) and content.strip():
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                if part.get("type") == "text":
                    parts.append(str(part.get("text") or ""))
                elif "text" in part:
                    parts.append(str(part.get("text") or ""))
        joined = "".join(parts).strip()
        if joined:
            return joined
    return ""


def call_llm(
    *,
    messages: list[dict[str, Any]],
    credentials: dict[str, str] | None = None,
    temperature: float = 0,
    max_tokens: int | None = None,
    timeout: int = 45,
) -> tuple[str | None, str | None]:
    """OpenAI-compatible chat/completions (OpenRouter/DeepSeek OK). Returns (text, error)."""
    creds = credentials or {}
    key = (creds.get("api_key") or settings.llm_api_key or "").strip()
    base = (creds.get("api_base") or settings.llm_api_base or "").strip().rstrip("/")
    model = (creds.get("model") or settings.llm_model or "").strip() or "gpt-4.1-mini"
    if not key:
        return None, "нет API key"
    if not base:
        return None, "нет API base"
    payload: dict[str, Any] = {
        "model": model,
        "temperature": temperature,
        "messages": messages,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    # DeepSeek-style reasoning on OpenRouter (single-shot; we only read final content)
    model_l = model.lower()
    if "deepseek" in model_l or "reasoning" in model_l:
        payload["reasoning"] = {"enabled": True}
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    if "openrouter.ai" in base:
        headers["HTTP-Referer"] = "https://tunnelops.local"
        headers["X-Title"] = "TunnelOps"
    req = urllib.request.Request(
        f"{base}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with _llm_urlopen(req, timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        msg = body["choices"][0]["message"]
        text = _llm_message_text(msg)
        if not text:
            return None, "пустой content в ответе LLM"
        return text, None
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:240]
        except Exception:
            pass
        return None, humanize_llm_error(f"HTTP {exc.code}: {detail or exc.reason}")
    except (urllib.error.URLError, TimeoutError, OSError, KeyError, IndexError, json.JSONDecodeError, TypeError) as exc:
        return None, humanize_llm_error(str(exc) or exc.__class__.__name__)



def test_llm_connection(
    *,
    credentials: dict[str, str] | None = None,
) -> dict[str, Any]:
    text, err = call_llm(
        messages=[
            {
                "role": "user",
                "content": 'Reply with JSON only: {"ok": true}',
            }
        ],
        credentials=credentials,
        temperature=0,
        max_tokens=64,
        timeout=30,
    )
    if err:
        return {"ok": False, "error": err}
    return {"ok": True, "sample": (text or "")[:200]}


def suggest_routes(
    *,
    seed: str,
    vpn_ip: str,
    admin_dir: Path,
    history_hosts: list[str] | None = None,
    known_domains: list[str] | None = None,
    dns_lookup: Callable[[str], dict[str, list[str]]] | None = None,
) -> dict[str, Any]:
    gather = gather_candidates(
        seed=seed,
        vpn_ip=vpn_ip,
        admin_dir=admin_dir,
        dns_lookup=dns_lookup,
        history_hosts=history_hosts,
        known_domains=known_domains,
    )
    allowed_domains = set(gather["domains"])
    allowed_cidrs = set(gather["cidrs"])
    notes = ""
    source = "gather"
    try:
        from . import secret_store as ss

        creds = ss.resolve_llm_credentials(admin_dir)
    except Exception:
        creds = None
    llm_text, llm_err = call_llm(
        messages=[
            {
                "role": "system",
                "content": (
                    "Return ONLY JSON object with keys domains (array of strings), "
                    "cidrs (array of strings), notes (string). "
                    "notes must be short Russian (1-2 sentences). "
                    "Do not invent hosts or networks outside the provided facts; "
                    "you may filter or group candidates."
                ),
            },
            {
                "role": "user",
                "content": json.dumps(
                    {
                        "seed": gather["seed"],
                        "domains": gather["domains"],
                        "cidrs": gather["cidrs"],
                        "facts": gather.get("facts"),
                    },
                    ensure_ascii=False,
                ),
            },
        ],
        credentials=creds,
        temperature=0,
        timeout=45,
    )
    domains = list(gather["domains"])
    cidrs = list(gather["cidrs"])
    if llm_err:
        gather["warnings"].append(llm_err)
    elif llm_text:
        try:
            parsed = parse_llm_route_json(
                llm_text,
                allowed_domains=allowed_domains,
                allowed_cidrs=allowed_cidrs,
            )
            if parsed["domains"] or parsed["cidrs"]:
                domains = parsed["domains"] or domains
                cidrs = parsed["cidrs"]
                notes = parsed["notes"]
                source = "gather+llm"
        except (json.JSONDecodeError, TypeError, ValueError) as exc:
            gather["warnings"].append(f"llm_parse: {exc}")

    return {
        "seed": gather["seed"],
        "domains": domains,
        "cidrs": cidrs,
        "notes": notes,
        "source": source,
        "warnings": gather["warnings"],
        "gather": gather,
    }
