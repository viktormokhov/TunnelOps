#!/usr/bin/env bash
# Первая установка enter-node: вопросы → env → sing-box → compose → bootstrap.
set -euo pipefail
cd "$(dirname "$0")"

die() { echo "ERROR: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "нужен $1"; }

ask() {
  # ask VAR "prompt" "default"
  local var="$1" prompt="$2" def="${3-}"
  local reply
  if [[ -n "$def" ]]; then
    read -r -p "$prompt [$def]: " reply || true
    reply="${reply:-$def}"
  else
    while true; do
      read -r -p "$prompt: " reply || true
      [[ -n "$reply" ]] && break
      echo "  (обязательно)"
    done
  fi
  printf -v "$var" '%s' "$reply"
}

ask_yn() {
  local var="$1" prompt="$2" def="${3:-y}"
  local reply
  read -r -p "$prompt [$def]: " reply || true
  reply="${reply:-$def}"
  case "$reply" in
    y|Y|yes|YES) printf -v "$var" 'y' ;;
    *) printf -v "$var" 'n' ;;
  esac
}

set_kv() {
  # set_kv FILE KEY VALUE — создать/заменить KEY= в файле
  local file="$1" key="$2" value="$3"
  local tmp
  tmp="$(mktemp)"
  if [[ -f "$file" ]] && grep -q "^${key}=" "$file"; then
    # не трогаем inline-комментарии после значения — пишем чистую строку
    awk -v k="$key" -v v="$value" '
      BEGIN { done=0 }
      $0 ~ ("^" k "=") && !done { print k "=" v; done=1; next }
      { print }
      END { if (!done) print k "=" v }
    ' "$file" >"$tmp"
  else
    cat "$file" 2>/dev/null >"$tmp" || true
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  mv "$tmp" "$file"
}

sync_env_pair() {
  local key="$1" value="$2"
  set_kv .env "$key" "$value"
  set_kv admin/.env "$key" "$value"
}

rand_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

echo "=== TunnelOps install ==="
need docker
docker compose version >/dev/null 2>&1 || die "нужен Docker Compose plugin (docker compose)"
[[ -e /dev/net/tun ]] || echo "WARN: нет /dev/net/tun — Amnezia/WG/sing-box могут не подняться"

# --- 1. шаблоны ---
bash ./init.sh

# --- 2. интерактив ---
echo
echo "Параметры (Enter = значение по умолчанию, где указано)."
ask ADMIN_PASSWORD "Пароль админки"
ask SESSION_SECRET "SESSION_SECRET (пусто = сгенерировать)" ""
if [[ -z "$SESSION_SECRET" ]]; then
  SESSION_SECRET="$(rand_secret)"
  echo "  сгенерирован SESSION_SECRET (${#SESSION_SECRET} символов)"
fi
ask ADMIN_PORT "ADMIN_PORT" "8088"
ask ADMIN_BIND "ADMIN_BIND (127.0.0.1 = только SSH/VPN; 0.0.0.0 = временно WAN)" "127.0.0.1"
ask ENTER_PUBLIC_IP "Публичный IPv4 enter (опц., allowlist exit)" ""

sync_env_pair ADMIN_PASSWORD "$ADMIN_PASSWORD"
sync_env_pair SESSION_SECRET "$SESSION_SECRET"
sync_env_pair ADMIN_PORT "$ADMIN_PORT"
sync_env_pair ADMIN_BIND "$ADMIN_BIND"
if [[ -n "$ENTER_PUBLIC_IP" ]]; then
  sync_env_pair ENTER_PUBLIC_IP "$ENTER_PUBLIC_IP"
fi

echo
echo "Запись: .env и admin/.env"
grep -E '^(ADMIN_PASSWORD|SESSION_SECRET|ADMIN_PORT|ADMIN_BIND|ENTER_PUBLIC_IP)=' .env | sed 's/PASSWORD=.*/PASSWORD=***/; s/SECRET=.*/SECRET=***/'

ask_yn DO_BUILD "Скачать sing-box + docker compose up -d --build?" "y"
if [[ "$DO_BUILD" != "y" ]]; then
  echo "Ок. Дальше вручную: download-sing-box → compose up → compose-bootstrap."
  exit 0
fi

# --- 3. sing-box binary ---
bash host-scripts/scripts/download-sing-box.sh

# --- 4. compose ---
docker compose up -d --build

# --- 5. bootstrap (sudo) ---
ask_yn DO_BOOT "Запустить compose-bootstrap.sh (nDPI, host-agent, watchers)?" "y"
if [[ "$DO_BOOT" == "y" ]]; then
  if [[ "$(id -u)" -eq 0 ]]; then
    bash host-scripts/scripts/compose-bootstrap.sh
  else
    sudo bash host-scripts/scripts/compose-bootstrap.sh
  fi
  # sock должен быть файлом сокета до mount в контейнер
  if [[ -d /opt/tunnel-ops-host/agent.sock ]]; then
    echo "WARN: agent.sock был каталогом — чиню"
    sudo systemctl stop tunnel-ops-agent 2>/dev/null || true
    sudo rm -rf /opt/tunnel-ops-host/agent.sock
    sudo systemctl start tunnel-ops-agent
    sleep 1
  fi
  docker compose up -d --force-recreate tunnel-ops
fi

echo
echo "=== Готово ==="
echo "Админка: http://${ADMIN_BIND}:${ADMIN_PORT}/  (с хоста: SSH -L или VIP)"
echo "Пароль: тот, что задали выше."
echo "Протоколы VPN: Настройки → Клиенты VPN."
echo "Доки: SETUP.md, docs/CONFIGURATION.md"
