#!/usr/bin/env bash
# Host UFW: status / allow / deny / delete — только валидированные argv.
set -euo pipefail

usage() {
  echo "usage: firewall-ufw.sh status|allow|deny|delete ..." >&2
  exit 2
}

host_ufw() {
  if command -v nsenter >/dev/null 2>&1; then
    nsenter -t 1 -m -u -i -n -- "$@"
  else
    "$@"
  fi
}

ok_proto() {
  case "$1" in
    tcp|udp|any) return 0 ;;
    *) return 1 ;;
  esac
}

ok_port_part() {
  local p="$1"
  [[ "$p" =~ ^[0-9]+$ ]] || return 1
  ((p >= 1 && p <= 65535))
}

ok_port() {
  local s="$1" a b
  if [[ "$s" == *:* ]]; then
    a="${s%%:*}"
    b="${s#*:}"
    [[ "$b" != *:* ]] || return 1
    ok_port_part "$a" && ok_port_part "$b" && ((a <= b))
  else
    ok_port_part "$s"
  fi
}

ok_cidr() {
  local s="$1"
  [[ -z "$s" || "$s" == "any" ]] && return 0
  [[ "$s" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/([0-9]|[1-2][0-9]|3[0-2]))?$ ]]
}

ok_comment() {
  [[ "$1" =~ ^[A-Za-z0-9._:/@+[:space:]-]{0,80}$ ]]
}

ok_num() {
  [[ "$1" =~ ^[1-9][0-9]*$ ]]
}

cmd_status() {
  FW_UFW_RAW="$(host_ufw ufw status numbered 2>/dev/null || true)"
  FW_DOCKER="$(host_ufw iptables -L DOCKER -n --line-numbers 2>/dev/null || true)"
  FW_NAT="$(host_ufw iptables -t nat -L PREROUTING -n --line-numbers 2>/dev/null || true)"
  FW_POLICIES="$(
    host_ufw iptables -L INPUT -n 2>/dev/null | head -n1
    host_ufw iptables -L FORWARD -n 2>/dev/null | head -n1
    host_ufw iptables -L OUTPUT -n 2>/dev/null | head -n1
  )"
  export FW_UFW_RAW FW_DOCKER FW_NAT FW_POLICIES
  python3 <<'PY'
import json, os, re

raw = os.environ.get("FW_UFW_RAW", "")
filter_docker = os.environ.get("FW_DOCKER", "")
nat_prerouting = os.environ.get("FW_NAT", "")
policies_raw = os.environ.get("FW_POLICIES", "")

enabled = bool(re.search(r"(?im)^Status:\s*active\b", raw))
pat = re.compile(
    r"^\[\s*(\d+)\]\s+(\S+(?:\s+\(v6\))?)\s+"
    r"(ALLOW|DENY|REJECT|LIMIT)(?:\s+(IN|OUT))?\s+"
    r"(.+?)(?:\s+#\s*(.*))?$"
)
rules = []
for line in raw.splitlines():
    m = pat.match(line.strip())
    if not m:
        continue
    num, to, action, direction, frm, comment = m.groups()
    act = f"{action} {direction}".strip() if direction else action
    frm = (frm or "").strip()
    comment = (comment or "").strip()
    if " #" in frm and not comment:
        frm, _, comment = frm.partition(" #")
        frm, comment = frm.strip(), comment.strip()
    rules.append(
        {"num": int(num), "to": to, "action": act, "from": frm, "comment": comment}
    )


def parse_ipt_table(text: str) -> list[dict]:
    out = []
    row = re.compile(
        r"^(\d+)\s+(\S+)\s+(\S+)\s+\S+\s+(\S+)\s+(\S+)(?:\s+(.*))?$"
    )
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith(("Chain", "num ", "target")):
            continue
        m = row.match(line)
        if not m:
            continue
        num, target, prot, src, dst, extra = m.groups()
        out.append(
            {
                "num": int(num),
                "target": target,
                "proto": prot,
                "source": src,
                "destination": dst,
                "extra": (extra or "").strip(),
            }
        )
    return out


policies = []
for line in policies_raw.splitlines():
    m = re.match(r"^Chain\s+(\S+)\s+\(policy\s+(\S+)\)", line.strip())
    if m:
        policies.append({"chain": m.group(1), "policy": m.group(2)})

print(
    json.dumps(
        {
            "enabled": enabled,
            "rules": rules,
            "policies": policies,
            "docker": parse_ipt_table(filter_docker),
            "nat": parse_ipt_table(nat_prerouting),
        },
        ensure_ascii=False,
    )
)
PY
}

cmd_add() {
  local action="$1" proto="$2" port="$3" from="${4:-}" comment="${5:-}"
  ok_proto "$proto" || { echo "bad proto" >&2; exit 2; }
  ok_port "$port" || { echo "bad port" >&2; exit 2; }
  ok_cidr "$from" || { echo "bad cidr" >&2; exit 2; }
  ok_comment "$comment" || { echo "bad comment" >&2; exit 2; }

  local args=("$action")
  if [[ -n "$from" && "$from" != "any" ]]; then
    args+=(from "$from" to any port "$port")
    if [[ "$proto" != "any" ]]; then
      args+=(proto "$proto")
    fi
  else
    if [[ "$proto" == "any" ]]; then
      args+=("$port")
    else
      args+=("${port}/${proto}")
    fi
  fi
  if [[ -n "$comment" ]]; then
    args+=(comment "$comment")
  fi
  host_ufw ufw "${args[@]}"
  echo "OK"
}

cmd_delete() {
  local n="$1"
  ok_num "$n" || { echo "bad number" >&2; exit 2; }
  host_ufw ufw --force delete "$n"
  echo "OK"
}

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    status) cmd_status ;;
    allow|deny)
      [[ $# -ge 2 ]] || usage
      cmd_add "$cmd" "$1" "$2" "${3:-}" "${4:-}"
      ;;
    delete)
      [[ $# -ge 1 ]] || usage
      cmd_delete "$1"
      ;;
    *) usage ;;
  esac
}

main "$@"
