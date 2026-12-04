# Стек TunnelOps

Технологии, контейнеры и то, как устроена админка (React → FastAPI). Для установки — [SETUP.md](../SETUP.md), для фич UI — [FEATURES.md](FEATURES.md), для настройки — [CONFIGURATION.md](CONFIGURATION.md).

## Обзор

| Слой | Технологии |
|------|------------|
| Админка API | Python ≥3.15, FastAPI, Uvicorn, Pydantic v2 / pydantic-settings, Starlette sessions |
| Админка UI | React 19, TypeScript, Vite, TanStack Query |
| Зависимости Python | Poetry (`admin/pyproject.toml`); `requirements.txt` — экспорт для Docker |
| VPN inbound | AmneziaWG 3.x (`amneziawg-go`), WireGuard (plain), VLESS+Reality (sing-box inbound) |
| Маршрутизация / DNS | sing-box, AdGuard Home |
| Хост | Docker Compose, netns `vpn-core`, `to-host-agent` (allowlist), ufw, nDPI (`xt_ndpi`) |

Один образ **`tunnel-ops`**: multi-stage Dockerfile (Node собирает UI → Python runtime отдаёт `web/dist` + API). Отдельный контейнер только под фронт **не нужен** (same-origin cookie-сессия, VPN-only доступ).

## Контейнеры Compose

Большинство сервисов делят netns **`vpn-core`**. AdGuard — в `vpn-internal` (VIP/DNAT).

| Контейнер | Обязателен | Роль |
|-----------|------------|------|
| `vpn-core` | да | Владелец netns; наружу `ADMIN_PORT` и порты плагинов |
| `tunnel-ops` | да | Админка: React SPA + FastAPI (`network_mode: service:vpn-core`) |
| `sing-box-router` | да | Политика маршрутов, geo, VLESS inbound, туннели к exit, Clash API |
| `adguardhome` | да | DNS клиентов (AWG/WG) на VPN VIP |
| `amnezia-awg2` | нет | Inbound AmneziaWG 3.x / том для plain WG — из UI |
| `vless-tcp-map` | нет | Проброс TCP VLESS на хост, если нет docker publish |

## Админка: от React до хоста

```
Браузер (SSH -L / VPN VIP)
    │  GET /  или  /login
    ▼
tunnel-ops (FastAPI)
    ├── /static/ui/*     ← admin/web/dist  (Vite build)
    ├── /static/css|i18n ← admin/web/assets
    ├── POST /login      ← Starlette session cookie
    └── /api/*           ← app/api/* → services → domain → infra
                              │
                              ▼
                     host-agent sock (allowlist)
                              │
              docker exec / host-scripts / apply
```

### Frontend (`admin/web`)

| Часть | Назначение |
|-------|------------|
| Vite `base: /static/ui/` | prod-ассеты под этим префиксом |
| `src/App.tsx` | `/login` → `LoginPage`, иначе `Shell` |
| `src/api.ts` | `fetch` JSON; **401 → `/login`** |
| TanStack Query | чтение (dashboard, lists…); мутации через `api` |
| `src/tabs/*` | вкладки UI (overview, clients, exits, …) |
| `src/modals/*` | протоколы, клиенты, exits, speedtest, пароль… |
| `assets/css`, `assets/i18n` | внешний вид и ru/en |

**Dev:** Vite `:5173` + uvicorn `:8088`. Прокси `/api`, `POST /login`, `/logout` → API; `GET /login` остаётся SPA Vite.

**Prod:** `GET /` и `GET /login` отдают один и тот же `web/dist/index.html`; логин — форма `POST /login`.

### Backend (`admin/app`)

| Пакет | Назначение |
|-------|------------|
| `main.py` | lifespan, middleware (session + lang), static mounts, `include_routers` |
| `api/` | HTTP: spa, overview, traffic, geo, clients, routing, settings, exits |
| `services/` | фасад для UI (склейка домена) |
| `clients/` | AWG / WG / VLESS пиры, QR, sync clientsTable, presence |
| `exits/` | SSH provision, туннели enter↔exit (AWG/VLESS), DDNS, path-check |
| `routing/` | `routing.json`, правила sing-box, пресеты, LLM-подсказки |
| `protocols/` | `protocols.json`, jobs apply на хост |
| `traffic/` | ACL, stats, nDPI meta, health, site/history |
| `infra/` | dockerutil (host-agent / local docker CLI) |
| `backup/` | export/import архива админ-конфига |
| `auth.py`, `i18n.py` | пароль сессии; строки API по cookie `lang` |

Секреты и runtime-стейт — под `sing-box/admin/` и `amnezia/awg/` (**не в git**, кроме `*.example`).

### Auth и i18n

- Сессия: `SessionMiddleware` + `session["auth"]`; мутации только через `Depends(require_auth)`.
- Язык UI: `localStorage` + cookie `lang`; API-ошибки — `LangMiddleware` + каталоги `web/assets/i18n/{ru,en}.json`.

## Хост

| Компонент | Роль |
|-----------|------|
| `host-scripts/scripts/compose-bootstrap.sh` | один раз: symlink в `/opt/…`, nDPI, agent, watchers |
| `tunnel-ops-agent` / `to-host-agent.py` | allowlist docker/scripts; **не** raw `docker.sock` в admin |
| `sync-clients-table.sh` | cron: `python -m app.clients.clients_table_sync` в контейнере admin |
| ufw + publish / `vless-tcp-map` | listen-порты протоколов после apply из UI |

## Версии (ориентир)

Смотрите lock-файлы: `admin/poetry.lock`, `admin/web/package-lock.json`, теги образов в `.env.example` / compose (`amneziawg-go`, sing-box). Python в Docker — **3.15-slim** (`admin/Dockerfile`).

## См. также

- [FEATURES.md](FEATURES.md) — что умеет продукт по вкладкам UI  
- [CONFIGURATION.md](CONFIGURATION.md) — как настроить после установки  
- [THIRD_PARTY.md](THIRD_PARTY.md) — лицензии чужого кода  
- [AGENTS.md](../AGENTS.md) — правила для разработчиков/агентов (структура репо)
