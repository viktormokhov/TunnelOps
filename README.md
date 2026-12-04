# TunnelOps

Self-hosted **enter-node**: клиенты **AmneziaWG 3.x** / WireGuard / **VLESS+Reality**, маршрутизация через sing-box, DNS AdGuard и веб-админка для пиров и exit-нод.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/screenshots/login.png" alt="Вход в TunnelOps" width="720">
</p>
<p align="center">
  <img src="docs/screenshots/overview.png" alt="Обзор TunnelOps" width="900">
</p>

| Клиенты | Карточка клиента |
|:-------:|:----------------:|
| ![Клиенты](docs/screenshots/clients.png) | ![Клиент](docs/screenshots/client-detail.png) |

| Выходные ноды | Speedtest |
|:-------------:|:---------:|
| ![Выходные ноды](docs/screenshots/exits.png) | ![Speedtest](docs/screenshots/speedtest.jpg) |

| Маршруты по доменам | Маршруты IP |
|:-------------------:|:-----------:|
| ![Домены](docs/screenshots/domains.png) | ![IP CIDR](docs/screenshots/ip-routes.png) |

```
Клиенты (AmneziaWG / WG / VLESS — после включения плагина)
        │
        ▼
   netns vpn-core
        ├── AmneziaWG 3.x (контейнер amnezia-awg2)
        ├── sing-box-router ──► VLESS inbound + direct / exit-туннели
        ├── AdGuard (DNS / UI на VPN VIP)
        └── tunnel-ops (админка UI + API)
```

`amnezia-awg2` — только **имя Docker-контейнера/образа**. Протокол и tools — **AmneziaWG 3.x** (`amneziawg-go` / `amneziawg-tools`).  
Клиентский **VLESS+Reality** — inbound в том же `sing-box-router` (не отдельный контейнер). Exit↔enter VLESS — отдельно, при провижининге выходных нод.

## Возможности

- **Клиенты VPN** — AmneziaWG 3.x, plain WireGuard и VLESS+Reality (плагины вкл/выкл из UI); карточка пира: exit, full-tunnel, LAN/admin ACL, маршруты, nDPI/сайты, rate limit, QR/конфиг
- **Выходные ноды** — SSH-провижининг AWG / WG / VLESS+Reality exit
- **Speedtest** — замер Direct или выбранного exit: ↓/↑ через Cloudflare (5–100 МБ), пинг/джиттер через Clash API (или ICMP)
- **Kill-switch** — `fail_closed`: мёртвый exit → `reject`, без утечки в `direct` (тумблер в Настройки → Сеть)
- **Маршруты** — домены, IP CIDR, geo-блоки, персональные маршруты на клиента (sing-box; VLESS — по `auth_user`)
- **nDPI-блоки** — AWG/WG через `xt_ndpi` в netns Amnezia; у VLESS — port/protocol matchers в sing-box
- **Rate limit** — AWG/WG: `tc` на `awg0`; VLESS: лимит по текущему публичному IP на egress
- **Трафик** — объём по интерфейсам и клиентам, top sites / история внешних IP
- **Доступ** — peer isolation, опциональный LAN ACL (`ENABLE_LAN_ACCESS`), админ-флаг на клиента
- **DNS** — AdGuard Home на VPN VIP для AWG/WG
- **Host-agent** — allowlist exec/inspect/scripts вместо raw `docker.sock` в `tunnel-ops`
- **Бэкап / восстановление** — конфиг, клиенты, ключи из Настроек
- **Админка** — bind на `127.0.0.1` (SSH `-L` / VPN VIP), i18n ru/en

## Документация

| Документ | О чём |
|----------|--------|
| **[SETUP.md](SETUP.md)** | Установка на VPS: клон, `.env`, compose, bootstrap |
| **[docs/STACK.md](docs/STACK.md)** | Стек: контейнеры, React → FastAPI → host-agent, auth/i18n |
| **[docs/FEATURES.md](docs/FEATURES.md)** | Возможности по вкладкам UI и карта «tab → код» |
| **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)** | Настройка после установки: протоколы, клиенты, exits, Speedtest, маршруты, firewall |
| **[docs/THIRD_PARTY.md](docs/THIRD_PARTY.md)** | Лицензии зависимостей и образов |

## Контейнеры

Большинство VPN-сервисов делят один network namespace — **`vpn-core`**. AdGuard в сети `vpn-internal`, доступен через VIP/DNAT.

| Контейнер | Обязателен | Роль |
|-----------|------------|------|
| **`vpn-core`** | да | Владелец netns; наружу `ADMIN_PORT` и порты плагинов (UDP AWG/WG; TCP VLESS — publish или `vless-tcp-map`) |
| **`tunnel-ops`** | да | Админка UI + API (`network_mode: service:vpn-core`) |
| **`sing-box-router`** | да | Политика маршрутов, geo/blocks, VLESS inbound, туннели к exit |
| **`adguardhome`** | да | DNS клиентов в `vpn-internal` (AWG/WG) |
| **`amnezia-awg2`** | нет | Inbound **AmneziaWG 3.x** — из Настройки → Клиенты VPN |

Выключение AmneziaWG останавливает плагин, но не `vpn-core` / админку / sing-box. Админка по умолчанию на `127.0.0.1:ADMIN_PORT` (SSH-туннель или VPN VIP).

## Требования

- Ubuntu 24.04+ (`amd64`), Docker Engine + Compose plugin
- `/dev/net/tun` на хосте
- Публичный IPv4
- TCP **`ADMIN_PORT`** на **`ADMIN_BIND`** (дефолт `127.0.0.1:8088`); WAN только при временном `ADMIN_BIND=0.0.0.0`
- Listen-порт должен быть свободен на enter (UI покажет занятые); default VLESS **443**. Apply: ufw + проброс на `vpn-core`

## Быстрый старт

```bash
git clone https://github.com/viktormokhov/TunnelOps.git tunnelops && cd tunnelops
bash init.sh
# задайте ADMIN_PASSWORD и SESSION_SECRET в .env и admin/.env

bash host-scripts/scripts/download-sing-box.sh
docker compose up -d --build
sudo bash host-scripts/scripts/compose-bootstrap.sh
```

`ssh -L 8088:127.0.0.1:8088 user@SERVER` → `http://127.0.0.1:8088` → **Настройки → Клиенты VPN**.  
Из VPN: `http://$ADMIN_VIP:8088`.

Подробности — в [SETUP.md](SETUP.md), [docs/STACK.md](docs/STACK.md), [docs/FEATURES.md](docs/FEATURES.md) и [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Конфигурация (кратко)

См. `.env.example`:

- `ADMIN_PASSWORD` / `SESSION_SECRET` — вход в админку  
- `VPN_SUBNET`, `ADMIN_VIP`, `ADGUARD_VIP`, `ADGUARD_REAL` — сеть  
- Опционально `ENTER_PUBLIC_IP` — allowlist для harden exit  
- `CLASH_API_*` — журнал / live connections / лимит сессий VLESS (только ASCII в значении строки)

Endpoint / порт / DNS (AWG/WG) / SNI (VLESS) — в UI → **Клиенты VPN** (`protocols.json`).  
VLESS-пиры и Reality-ключи: `sing-box/admin/vless_clients.json`, `vless_reality_keys.json` (не в git). У каждого VLESS-пира — `vpn_ip` из пула, политики по `auth_user`; LAN/admin ACL как у AWG пока нет.  

## Структура репозитория

```
.
├── docker-compose.yml
├── .env.example
├── LICENSE                 # MIT — код TunnelOps
├── SETUP.md
├── docs/
│   ├── STACK.md            # технологии и поток React → API → host
│   ├── FEATURES.md         # покрытие фич по вкладкам UI
│   ├── CONFIGURATION.md
│   ├── THIRD_PARTY.md      # чужие компоненты
│   └── screenshots/        # login, overview, clients, exits, speedtest, …
├── admin/                  # tunnel-ops: FastAPI + React (web/)
├── amnezia/                # Dockerfile → amneziawg-go (AmneziaWG 3.x)
├── vpn-core/
├── sing-box/               # бинарник не в git; скачивается скриптом
├── adguard/
└── host-scripts/
```

## Безопасность

- Не коммитьте `.env`, `awg*.conf`, SSH-ключи exit, БД AdGuard, `sing-box/admin/*` (кроме `*.example`).
- Для провижининга exit предпочтительны SSH-ключи.
- Держите `ADMIN_BIND=127.0.0.1` (SSH `-L` / VPN VIP).

## Разработка админки

Один контейнер / один процесс API отдаёт собранный UI (`admin/web/dist`). Стек и схема пакетов — [docs/STACK.md](docs/STACK.md).

```bash
cd admin
poetry install
poetry export -f requirements.txt --only main --without-hashes -o requirements.txt
poetry run uvicorn app.main:app --reload --port 8088

# UI (Vite :5173, proxy /api и POST /login → :8088)
cd web && npm install && npm run dev
```

## Лицензия

Код TunnelOps — **[MIT](LICENSE)**.

Сторонние компоненты (AmneziaWG, sing-box, AdGuard и др.) — под своими лицензиями: **[docs/THIRD_PARTY.md](docs/THIRD_PARTY.md)**.
