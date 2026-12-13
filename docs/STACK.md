# Стек TunnelOps

Технологии, контейнеры и то, как устроена админка (React → FastAPI). Для установки — [SETUP.md](../SETUP.md), для фич UI — [FEATURES.md](FEATURES.md), для настройки — [CONFIGURATION.md](CONFIGURATION.md).

## Обзор

| Слой | Технологии |
|------|------------|
| Админка API | Python ≥3.15, FastAPI, Uvicorn, Pydantic v2 / pydantic-settings, Starlette sessions |
| Админка UI | React 19, TypeScript, Vite, TanStack Query |
| Зависимости Python | Poetry (`admin/pyproject.toml`); `requirements.txt` — экспорт для Docker |
| VPN inbound | AmneziaWG 3.x (`amneziawg-go`), WireGuard (plain), VLESS+Reality (sing-box inbound) |
| Маршрутизация / DNS | sing-box (route / route-options / Reality), AdGuard Home |
| Карта | MapLibre + offline/online tiles; geo enrichment публичных IP |
| Хост | Docker Compose, netns `vpn-core`, `to-host-agent` (allowlist), ufw, nDPI (`xt_ndpi`) |

Один образ **`tunnel-ops`**: multi-stage Dockerfile (Node собирает UI → Python runtime отдаёт `web/dist` + API). Отдельный контейнер только под фронт **не нужен** (same-origin cookie-сессия, VPN-only доступ).

## Контейнеры Compose

Большинство сервисов делят netns **`vpn-core`**. AdGuard — в `vpn-internal` (VIP/DNAT).

| Контейнер | Обязателен | Роль |
|-----------|------------|------|
| `vpn-core` | да | Владелец netns; наружу `ADMIN_PORT` и порты плагинов |
| `tunnel-ops` | да | Админка: React SPA + FastAPI (`network_mode: service:vpn-core`) |
| `sing-box-router` | да | Политика маршрутов, DPI route-options, geo, VLESS inbound, туннели к exit, Clash API |
| `adguardhome` | да | DNS клиентов (AWG/WG) на VPN VIP |
| `amnezia-awg2` | нет | Inbound AmneziaWG 3.x / том для plain WG — из UI |
| `vless-tcp-map` | нет | Проброс TCP VLESS на хост, если нет docker publish |

На **exit**-VPS при SSH provision появляются отдельные контейнеры (AWG exit и/или sing-box Reality) — не часть enter compose.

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
              docker exec / host-scripts / apply / ufw
```

### Frontend (`admin/web`)

| Часть | Назначение |
|-------|------------|
| Vite `base: /static/ui/` | prod-ассеты под этим префиксом |
| `src/App.tsx` | `/login` → `LoginPage`, иначе `Shell` |
| `src/api.ts` | `fetch` JSON; **401 → `/login`** |
| TanStack Query | чтение (dashboard, geomap, lists…); мутации через `api` |
| `src/tabs/*` | overview, routing, traffic, **geomap**, clients, exits, **geo**, ip-cidr, **health**, **firewall**, settings |
| `src/modals/*` | протоколы, клиенты, exits, **DpiBypass**, **ExitConnection**, speedtest, пароль… |
| `assets/css`, `assets/i18n` | внешний вид и ru/en |

**Dev:** Vite `:5173` + uvicorn `:8088`. Прокси `/api`, `POST /login`, `/logout` → API.  
**Prod:** `GET /` и `GET /login` → `web/dist/index.html`.

### Backend (`admin/app`)

| Пакет | Назначение |
|-------|------------|
| `main.py` | lifespan, middleware (session + lang), static mounts, `include_routers` |
| `api/` | HTTP: spa, overview, traffic, geo, clients, routing, settings, exits, firewall |
| `services/` | фасад для UI (apply, access, exits_ops, dashboard…) |
| `clients/` | AWG / WG / VLESS пиры, QR, sync clientsTable, presence |
| `exits/` | SSH provision, туннели enter↔exit, DDNS, path-check, **host_health**, secrets wrap |
| `routing/` | `routing.json`, правила sing-box, **dpi_bypass**, пресеты, LLM-подсказки |
| `protocols/` | `protocols.json`, jobs apply на хост |
| `traffic/` | ACL / multi-LAN, stats, nDPI meta, system health, geomap, site/history |
| `infra/` | dockerutil (host-agent / local docker CLI) |
| `backup/` | export/import архива админ-конфига |
| `auth.py`, `i18n.py` | пароль сессии; строки API по cookie `lang` |

Секреты и runtime-стейт — под `sing-box/admin/` и `amnezia/awg/` (**не в git**, кроме `*.example`).

### Auth, секреты и i18n

- Сессия: `SessionMiddleware` + `session["auth"]`; мутации только через `Depends(require_auth)`.
- At-rest: `secret_store.wrap_secret` / `SECRETS_KEY` (fallback `SESSION_SECRET`) для exit secrets.
- Язык UI: `localStorage` + cookie `lang`; API-ошибки — `LangMiddleware` + `web/assets/i18n/{ru,en}.json`.

### Порядок правил при Apply

Упрощённо (см. `services/apply.py`):

1. DPI `route-options` (+ опциональный DPI exit `route`)
2. Client routes / full-tunnel
3. LAN bypass
4. Domain / IP / geo / default exit / fail_closed

## Хост

| Компонент | Роль |
|-----------|------|
| `compose-bootstrap.sh` | один раз: symlink в `/opt/…`, nDPI, agent, watchers |
| `tunnel-ops-agent` / `to-host-agent.py` | allowlist docker/scripts; **не** raw `docker.sock` в admin |
| `write-amnezia-start.sh` | патч `amnezia/start.sh` (LAN ACL + exit conf hooks) |
| `sync-clients-table.sh` | cron: sync peers ↔ clientsTable |
| `update-component.sh` | обновление admin / sing-box / AdGuard с health pills |
| ufw + publish / `vless-tcp-map` | listen-порты протоколов после apply из UI |
| Firewall UI | ufw CRUD + обзор Docker/NAT через agent |

## Версии (ориентир)

Смотрите lock-файлы: `admin/poetry.lock`, `admin/web/package-lock.json`, теги образов в `.env.example` / compose (`amneziawg-go`, sing-box). Python в Docker — **3.15-slim** (`admin/Dockerfile`).

## См. также

- [FEATURES.md](FEATURES.md) — что умеет продукт по вкладкам UI  
- [CONFIGURATION.md](CONFIGURATION.md) — как настроить после установки  
- [THIRD_PARTY.md](THIRD_PARTY.md) — лицензии чужого кода  
- [AGENTS.md](../AGENTS.md) — правила для разработчиков/агентов  
