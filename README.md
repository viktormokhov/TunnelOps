# TunnelOps

Self-hosted **enter-node**: клиенты AmneziaWG / WireGuard, маршрутизация через sing-box, DNS AdGuard и веб-админка для пиров и exit-нод.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/screenshots/login.png" alt="Вход в TunnelOps" width="720">
</p>
<p align="center">
  <img src="docs/screenshots/overview.png" alt="Обзор TunnelOps" width="900">
</p>

```
Клиенты (AmneziaWG / WG — после включения плагина)
        │
        ▼
   netns vpn-core
        ├── amnezia-awg2 (опционально)
        ├── sing-box-router ──► direct / exit-туннели
        ├── AdGuard (DNS / UI на VPN VIP)
        └── tunnel-ops (админка UI + API)
```

## Возможности

- **Клиенты VPN** — AmneziaWG и plain WireGuard как плагины вкл/выкл в Настройках
- **Политика маршрутов** — домены, IP CIDR, geo, маршруты на клиента (sing-box)
- **Выходные ноды** — провижининг удалённых AWG/WG exit из админки
- **AdGuard DNS** для VPN-клиентов
- **Бэкап / восстановление** состояния из Настроек

## Документация

| Документ | О чём |
|----------|--------|
| **[SETUP.md](SETUP.md)** | Установка на VPS: клон, `.env`, compose, bootstrap |
| **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)** | Настройка после установки: протоколы, клиенты, exits, маршруты, firewall |

## Контейнеры

Большинство VPN-сервисов делят один network namespace — **`vpn-core`**. AdGuard в сети `vpn-internal`, доступен через VIP/DNAT.

| Контейнер | Обязателен | Роль |
|-----------|------------|------|
| **`vpn-core`** | да | Владелец netns; наружу публикует `ADMIN_PORT` и UDP плагинов |
| **`tunnel-ops`** | да | Админка UI + API (`network_mode: service:vpn-core`) |
| **`sing-box-router`** | да | Политика маршрутов, geo/blocks, туннели к exit |
| **`adguardhome`** | да | DNS клиентов в `vpn-internal` |
| **`amnezia-awg2`** | нет | Inbound AmneziaWG — поднимается из Настройки → Клиенты VPN |

Выключение Amnezia останавливает плагин, но не `vpn-core` / админку / sing-box. Админка с WAN (`http://SERVER_IP:ADMIN_PORT`) остаётся.

## Требования

- Ubuntu 24.04+ (`amd64`), Docker Engine + Compose plugin
- `/dev/net/tun` на хосте
- Публичный IPv4
- Временно открытый TCP **`ADMIN_PORT`** (по умолчанию `8088`) для первого входа с WAN
- После включения протокола — UDP listen-порт в firewall

## Быстрый старт

```bash
git clone https://github.com/viktormokhov/TunnelOps.git tunnelops && cd tunnelops
bash init.sh
# задайте ADMIN_PASSWORD и SESSION_SECRET в .env и admin/.env

bash host-scripts/scripts/download-sing-box.sh
docker compose up -d --build
sudo bash host-scripts/scripts/compose-bootstrap.sh
```

Откройте `http://SERVER_IP:8088` → **Настройки → Клиенты VPN** (endpoint + UDP).  
Дальше из туннеля: `http://$ADMIN_VIP:8088`.

Подробности — в [SETUP.md](SETUP.md) и [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Конфигурация (кратко)

См. `.env.example`:

- `ADMIN_PASSWORD` / `SESSION_SECRET` — вход в админку  
- `VPN_SUBNET`, `ADMIN_VIP`, `ADGUARD_VIP`, `ADGUARD_REAL` — сеть  
- Опционально `ENTER_PUBLIC_IP` — allowlist для harden exit  
- `CLASH_API_*` — журнал / live connections (только ASCII в значении строки)

Endpoint / порт / DNS клиентов — в UI → **Клиенты VPN** (`protocols.json`).  
Живое состояние: `sing-box/admin/` (в git не попадает). Ключи и пиры: `amnezia/awg/` (тоже ignore).

## Структура репозитория

```
.
├── docker-compose.yml
├── .env.example
├── LICENSE
├── SETUP.md
├── docs/
│   ├── CONFIGURATION.md
│   └── screenshots/
├── admin/              # tunnel-ops (API + UI)
├── amnezia/            # образ Amnezia + start.sh
├── vpn-core/           # постоянный netns
├── sing-box/           # бинарник + admin state (в git — примеры)
├── adguard/
└── host-scripts/       # bootstrap, apply протоколов, …
```

## Безопасность

- Не коммитьте `.env`, `awg*.conf`, SSH-ключи exit, БД AdGuard, `sing-box/admin/*` (кроме `*.example`).
- Для провижининга exit предпочтительны SSH-ключи.
- После bootstrap ограничьте `:8088` (только VPN / firewall).

## Разработка админки

```bash
cd admin
poetry install
poetry export -f requirements.txt --only main --without-hashes -o requirements.txt
poetry run uvicorn app.main:app --reload --port 8088
```

## Лицензия

[MIT](LICENSE)
