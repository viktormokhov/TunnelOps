# Возможности TunnelOps

Каталог функций **по вкладкам сайдбара** и связанным API. Стек — [STACK.md](STACK.md), установка — [SETUP.md](../SETUP.md), пошаговая настройка — [CONFIGURATION.md](CONFIGURATION.md).

Админка: React SPA + FastAPI в контейнере `tunnel-ops`. Доступ через SSH `-L` или VPN VIP (**не** публикуйте `ADMIN_BIND` на WAN без нужды).

---

## Вход и оболочка

| Фича | Описание |
|------|----------|
| Логин | `/login` → `POST /login` (session cookie). Ошибка → `?error=1`. |
| SPA | После входа — Shell с группами Monitoring / Config / System. Без сессии API → 401 → `/login`. |
| Язык | ru / en (`localStorage` + cookie `lang`); общие JSON в `web/assets/i18n/`. |
| Смена пароля | Модалка аккаунта; хранение через settings / `ADMIN_PASSWORD`. |
| Logout | Сброс сессии. |

---

## Monitoring

### Обзор (`overview`)

| Фича | Описание |
|------|----------|
| Дашборд | Сводка сервисов, пиров, exits. |
| nDPI health | Признак загруженного `xt_ndpi` (блоки DPI на AWG/WG). |
| Быстрый статус | Контейнеры / ключевые процессы через host-agent. |

### Журнал маршрутов (`routing` → nav «Логи»)

| Фича | Описание |
|------|----------|
| События | Разбор логов/событий sing-box / Clash для отладки политики. |
| Live connections | При настроенном Clash API — текущие соединения. |

### Трафик (`traffic`)

| Фича | Описание |
|------|----------|
| Объёмы | По интерфейсам и клиентам. |
| Top sites / история | Сайты и внешние IP (подсказки маршрутов, диагностика). |
| Stats API | Счётчики без выгрузки секретов. |

---

## Config

### Клиенты (`clients`)

| Фича | Описание |
|------|----------|
| Пиры AWG / WG / VLESS | Список, создание, правка, удаление; только включённые протоколы. |
| Конфиг / QR | Amnezia `.conf` / `vpn://`, plain WG, `vless://` + QR. |
| Карточка клиента | Exit, full-tunnel, персональные маршруты, блоки, rate limit, top sites. |
| ACL (AWG/WG) | Peer isolation, флаг «админ», опциональный LAN (`ENABLE_LAN_ACCESS`). |
| VLESS-специфика | `vpn_ip` из пула, политики по `auth_user`; rate limit по публичному IP; LAN/admin VIP пока нет. |
| clientsTable sync | `python -m app.clients.clients_table_sync` (host cron: `sync-clients-table.sh`). |

Протоколы inbound включаются не с этой вкладки, а из **Настройки → Клиенты VPN** (см. ниже и [CONFIGURATION §2](CONFIGURATION.md#2-клиенты-vpn-протоколы)).

### Выходные ноды (`exits`)

| Фича | Описание |
|------|----------|
| Каталог | Список exits, статус туннеля, endpoint (IP/DDNS). |
| SSH provision | Установка/обновление exit (предпочтительно ключ). |
| Туннель enter↔exit | AWG / WG / VLESS Reality; секреты в admin JSON (не в git). |
| DDNS | Обновление endpoint при смене IP. |
| Speedtest | Direct или выбранный exit: ↓/↑ Cloudflare, пинг/джиттер Clash API (или ICMP). |
| Path-check | Проверка пути до exit. |
| Harden | Allowlist вроде `ENTER_PUBLIC_IP`. |

### IP CIDR (`ip-cidr`)

| Фича | Описание |
|------|----------|
| Правила по IP/CIDR | Назначение: direct / block / конкретный exit. |
| Apply | Патч политики sing-box без ручного JSON. |

### Домены (`domains`)

| Фича | Описание |
|------|----------|
| Правила по доменам | То же направление, что у IP; персональные маршруты на клиента. |
| Пресеты / подсказки | Готовые наборы; опциональные LLM-подсказки (если включено). |

### Geo (`geo`)

| Фича | Описание |
|------|----------|
| Geo-блоки / маршруты | Выбор geoip/geosite → direct / block / exit. |
| Списки | Управление наборами для UI. |

---

## System

### Сервер / health (`health`)

| Фича | Описание |
|------|----------|
| Здоровье хоста | Проверки доступности сервисов и путей. |
| Диагностика | Связка с host-agent / контейнерами. |

### Настройки (`settings`)

| Фича | Описание |
|------|----------|
| Клиенты VPN (протоколы) | Вкл/выкл AmneziaWG 3.x, WireGuard, VLESS+Reality; listen-порт, endpoint, DNS, SNI/dest; busy-порты в UI. |
| Сеть | Kill-switch `fail_closed` (мёртвый exit → `reject`, без утечки в `direct`). |
| Пароль / язык | Учётная запись админки. |
| Backup / restore | Экспорт/импорт архива конфига (архив чувствительный). |
| Apply jobs | Хостовые скрипты через allowlist agent (не raw `docker.sock`). |

---

## Протоколы enter (детали)

Плагины независимы: выключение AWG/VLESS не роняет admin / sing-box / vpn-core.

| Протокол | Listen | Применение |
|----------|--------|------------|
| **AmneziaWG 3.x** | UDP + Jc/Jmin/… | Контейнер `amnezia-awg2`, conf в `amnezia/awg/` |
| **WireGuard** | UDP | Том/стек Amnezia (сначала включите AWG) |
| **VLESS + Reality** | TCP (default **443**) | Inbound в `sing-box-router` + ufw / publish / `vless-tcp-map` |

Клиентский VLESS ≠ exit VLESS: пиры enter — `clients/`; туннель enter→exit — `exits/exit_vless.py`.

**nDPI:** AWG/WG через `xt_ndpi` в netns; у VLESS те же чипы UI, но matchers портов/протоколов в sing-box (полного DPI Reality на enter нет).

---

## DNS (AdGuard)

Не отдельный пункт сайдбара, часть стека:

- AdGuard Home — DNS клиентов AWG/WG на VPN VIP.
- UI AdGuard / тома `adguard/`; VIP/DNAT при bootstrap.

---

## Карта «вкладка → код»

| UI tab | Frontend | Backend |
|--------|----------|---------|
| login | `web/src/LoginPage.tsx` | `api/spa.py`, `auth.py` |
| overview | `tabs/overview/` | `api/overview.py` |
| routing (логи) | `tabs/routing/` | `api/routing.py`, `routing/` |
| traffic | `tabs/traffic/` | `api/traffic.py`, `traffic/` |
| clients | `tabs/clients/` | `api/clients.py`, `clients/` |
| exits | `tabs/exits/` | `api/exits.py`, `exits/` |
| ip-cidr | `tabs/ipCidr/` | `api/routing.py`, `routing/` |
| domains | `tabs/domains/` | `api/routing.py`, `routing/` |
| geo | `tabs/geo/` | `api/geo.py` |
| health | `tabs/health/` (данные из dashboard) | `api/overview.py` → `services/dashboard.py`, `traffic/system_health.py` |
| settings | `tabs/settings/` + `modals/ProtocolModal.tsx` | `api/settings_routes.py`, `protocols/`, `backup/` |

---

## См. также

- [STACK.md](STACK.md) — технологии и поток React → API → host  
- [CONFIGURATION.md](CONFIGURATION.md) — env, тома, порты, DDNS, Reality, firewall  
- [THIRD_PARTY.md](THIRD_PARTY.md) — сторонние компоненты  
- [AGENTS.md](../AGENTS.md) — куда класть новый код
