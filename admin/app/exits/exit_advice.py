"""Post-provision hardening advice for a new exit VPS (facts + LLM checklist)."""

import json
import re
from pathlib import Path
from typing import Any

from app.routing.route_suggest import call_llm

FACTS_CMD = r"""set +e
echo "=== host ==="
hostname -f 2>/dev/null || hostname
uname -a
. /etc/os-release 2>/dev/null
echo "PRETTY=$PRETTY_NAME"
echo "VERSION=$VERSION_ID"
echo "UPTIME=$(uptime -p 2>/dev/null || uptime)"
echo "LOAD=$(cat /proc/loadavg 2>/dev/null)"
echo "MEM=$(free -h 2>/dev/null | awk '/Mem:/{print $2,$3,$7}')"
echo "DISK=$(df -h / 2>/dev/null | awk 'NR==2{print $2,$3,$5}')"
echo "=== ssh ==="
sshd -T 2>/dev/null | egrep '^(port|passwordauthentication|permitrootlogin|pubkeyauthentication|kbdinteractiveauthentication|challengeresponseauthentication|x11forwarding|allowusers|allowgroups|maxauthtries) ' || true
echo "SSH_SERVICE=$(systemctl is-active ssh 2>/dev/null || systemctl is-active sshd 2>/dev/null || echo unknown)"
echo "=== firewall ==="
echo "UFW=$(command -v ufw >/dev/null && ufw status verbose 2>/dev/null | head -n 25 || echo missing)"
echo "IPTABLES_POLICY_INPUT=$(iptables -L INPUT -n 2>/dev/null | awk 'NR==1{print $4}')"
echo "IPTABLES_INPUT=$(iptables -S INPUT 2>/dev/null | head -n 50)"
echo "IPTABLES_DOCKER_USER=$(iptables -S DOCKER-USER 2>/dev/null | head -n 30 || echo missing)"
echo "NFT=$(command -v nft >/dev/null && nft list ruleset 2>/dev/null | head -n 40 || echo missing)"
echo "=== ids ==="
echo "FAIL2BAN=$(systemctl is-active fail2ban 2>/dev/null || echo missing)"
echo "FAIL2BAN_JAILS=$(fail2ban-client status 2>/dev/null | head -n 20 || echo missing)"
echo "=== updates ==="
echo "UNATTENDED=$(dpkg -l unattended-upgrades 2>/dev/null | awk '/^ii/{print "installed"}' || echo missing)"
echo "NEEDRESTART=$(ls /var/run/reboot-required 2>/dev/null && echo reboot-required || echo ok)"
echo "APT_UPGRADABLE=$(apt list --upgradable 2>/dev/null | wc -l)"
echo "=== listeners ==="
(ss -tulpn 2>/dev/null || netstat -tulpn 2>/dev/null) | head -n 60
echo "=== docker ==="
docker ps --format '{{.Names}} {{.Image}} {{.Ports}} {{.Status}}' 2>/dev/null | head -n 30
echo "DOCKER_INFO=$(docker info 2>/dev/null | awk -F': ' '/Security Options|Rootless|Server Version|Cgroup/{print}' | tr '\n' '; ')"
echo "=== users ==="
echo "ROOT_KEYS=$(wc -l </root/.ssh/authorized_keys 2>/dev/null || echo 0)"
awk -F: '($3==0 || $3>=1000){print $1,$3,$7}' /etc/passwd | head -n 30
echo "=== sysctl ==="
sysctl net.ipv4.ip_forward net.ipv4.conf.all.rp_filter net.ipv6.conf.all.disable_ipv6 2>/dev/null
"""

FALLBACK_ITEMS = [
    {"id": "fail2ban", "category": "ids", "title": "Включить fail2ban для SSH", "detail": "Пакет/сервис отсутствует или неактивен — jail sshd обязателен.", "priority": "high"},
    {"id": "ssh-auth", "category": "ssh", "title": "Убрать root-логин и пароли SSH", "detail": "Только ключи; PermitRootLogin/PasswordAuthentication off.", "priority": "high"},
    {"id": "ufw", "category": "firewall", "title": "Включить default-deny firewall", "detail": "UFW/iptables: deny incoming, allow SSH и UDP exit.", "priority": "high"},
    {"id": "docker-publish", "category": "docker", "title": "Ограничить публикацию UDP exit", "detail": "Не оставляйте UDP на 0.0.0.0 без cloud/DOCKER-USER фильтра.", "priority": "high"},
    {"id": "docker-iptables", "category": "docker", "title": "Проверить DOCKER-USER и NAT", "detail": "Лишние published ports и ACCEPT в INPUT часто обходят UFW.", "priority": "medium"},
    {"id": "updates", "category": "updates", "title": "Автообновления безопасности", "detail": "Включите unattended-upgrades.", "priority": "medium"},
    {"id": "ports", "category": "network", "title": "Минимум слушающих портов", "detail": "Снаружи только SSH и UDP AmneziaWG.", "priority": "medium"},
    {"id": "sysctl", "category": "kernel", "title": "Проверить ip_forward/rp_filter", "detail": "Для exit нужен forwarding; rp_filter не должен ломать return path.", "priority": "medium"},
    {"id": "reboot", "category": "updates", "title": "Проверить reboot-required", "detail": "Если ядро обновлено — запланируйте reboot.", "priority": "low"},
    {"id": "audit", "category": "audit", "title": "Журналы auth/authpriv", "detail": "Убедитесь, что journald/rsyslog хранит SSH-ошибки дольше суток.", "priority": "low"},
]


def _exec_raw(client, command: str, timeout: int = 90) -> str:
    _stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    return (out or "") + (("\n" + err) if err.strip() else "")


def collect_facts(client) -> str:
    return _exec_raw(client, FACTS_CMD, timeout=120).strip()[:12000]


def _facts_digest(facts: str) -> list[dict[str, str]]:
    chips: list[dict[str, str]] = []
    low = facts.lower()
    for line in facts.splitlines():
        s = line.strip()
        if s.startswith("FAIL2BAN="):
            chips.append({"key": "fail2ban", "value": s.split("=", 1)[1][:40]})
        elif s.startswith("UFW="):
            chips.append({"key": "ufw", "value": s.split("=", 1)[1][:48]})
        elif s.startswith("IPTABLES_POLICY_INPUT="):
            chips.append({"key": "input", "value": s.split("=", 1)[1][:24]})
        elif s.startswith("UNATTENDED="):
            chips.append({"key": "updates", "value": s.split("=", 1)[1][:24]})
        elif s.startswith("NEEDRESTART="):
            chips.append({"key": "reboot", "value": s.split("=", 1)[1][:24]})
        elif s.lower().startswith("passwordauthentication "):
            chips.append({"key": "ssh_pass", "value": s.split()[-1][:16]})
        elif s.lower().startswith("permitrootlogin "):
            chips.append({"key": "ssh_root", "value": s.split()[-1][:16]})
        elif s.startswith("ROOT_KEYS="):
            chips.append({"key": "root_keys", "value": s.split("=", 1)[1][:8]})
    if "fail2ban=missing" in low or "fail2ban=inactive" in low:
        chips.append({"key": "risk", "value": "no fail2ban"})
    if "ufw=missing" in low or "inactive" in low:
        chips.append({"key": "risk", "value": "firewall off"})
    seen: set[str] = set()
    out: list[dict[str, str]] = []
    for c in chips:
        mark = c["key"] + ":" + c["value"]
        if mark in seen:
            continue
        seen.add(mark)
        out.append(c)
    return out[:12]


def _parse_payload(raw: str) -> tuple[str, list[dict[str, str]]]:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    data = json.loads(text)
    items: list[dict[str, str]] = []
    for row in data.get("items") or []:
        if not isinstance(row, dict):
            continue
        title = str(row.get("title") or "").strip()
        detail = str(row.get("detail") or "").strip()
        if not title:
            continue
        items.append({
            "id": str(row.get("id") or title)[:48],
            "category": str(row.get("category") or "general")[:24],
            "title": title[:140],
            "detail": detail[:520],
            "priority": str(row.get("priority") or "medium")[:16],
        })
    summary = str(data.get("summary") or "").strip()[:600]
    return summary, items


def _fallback(port: int | None) -> dict[str, Any]:
    items = []
    for it in FALLBACK_ITEMS:
        row = dict(it)
        if port and row["id"] in {"ufw", "docker-publish", "ports"}:
            row["detail"] = row["detail"].replace("UDP exit", f"UDP {port}").replace("UDP AmneziaWG", f"UDP {port}")
        items.append(row)
    return {
        "summary": "Базовый чеклист hardening для Ubuntu AmneziaWG exit.",
        "items": items,
        "source": "fallback",
        "facts_digest": [],
    }


def build_recommendations(
    *,
    facts: str,
    exit_id: str,
    listen_port: int | None,
    admin_dir: Path,
) -> dict[str, Any]:
    port = int(listen_port or 0) or None
    fallback = _fallback(port)
    fallback["facts_digest"] = _facts_digest(facts)
    try:
        from app.routing import secret_store as ss

        creds = ss.resolve_llm_credentials(admin_dir)
    except Exception:
        return fallback

    user = {
        "exit_id": exit_id,
        "listen_port": port,
        "role": "dedicated AmneziaWG exit VPS for private VPN hub (enter-node dials out to this host)",
        "facts": facts,
        "required_categories": [
            "ssh", "firewall", "ids", "updates", "docker", "network", "kernel", "audit",
        ],
    }
    sys_prompt = (
        "Return ONLY JSON object with keys: "
        "summary (Russian, 2-3 sentences), "
        "items (array of {id,category,title,detail,priority}). "
        "priority: high|medium|low. "
        "category one of: ssh,firewall,ids,updates,docker,network,kernel,audit. "
        "Produce 8-12 concrete actionable items grounded ONLY in provided facts. "
        "Mention exact ports/services from facts when relevant. "
        "Prefer Russian titles/details. No shell script blocks. No invented packages."
    )
    text, err = call_llm(
        messages=[
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": json.dumps(user, ensure_ascii=False)},
        ],
        credentials=creds,
        temperature=0.15,
        timeout=90,
    )
    if err or not text:
        out = dict(fallback)
        out["warning"] = err or "empty LLM"
        return out
    try:
        summary, parsed = _parse_payload(text)
    except Exception as exc:  # noqa: BLE001
        out = dict(fallback)
        out["warning"] = f"llm_parse: {exc}"
        return out
    if len(parsed) < 5:
        have = {i["id"] for i in parsed}
        for it in fallback["items"]:
            if it["id"] not in have:
                parsed.append(it)
    return {
        "summary": summary or fallback["summary"],
        "items": parsed[:12],
        "source": "llm",
        "facts_digest": fallback["facts_digest"],
    }
