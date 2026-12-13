# Возможности TunnelOps

Полный каталог функций продукта: по группам сайдбара, связанным API и runtime-данным.  
Стек — [STACK.md](STACK.md), установка — [SETUP.md](../SETUP.md), пошаговая настройка — [CONFIGURATION.md](CONFIGURATION.md).

Админка: React SPA + FastAPI в контейнере `tunnel-ops`. Доступ через SSH `-L` или VPN VIP (**не** публикуйте `ADMIN_BIND` на WAN без нужды).

Язык UI: **ru / en** (`localStorage` + cookie `lang`).

---

## Вход и оболочка

| Фича | Описание |
|------|----------|
| Логин | `/login` → `POST /login` (session cookie). Ошибка → `?error=1`. |
| SPA | После входа — Shell с группами **Monitoring / Config / Routing / System**. Без сессии API → 401 → `/login`. |
| Сайдбар | Сворачивается; активная вкладка в `localStorage`. Старый id `domains` редиректит на **Гео**. |
| Язык | ru / en; общие JSON в `web/assets/i18n/`. |
| Смена пароля | Модалка аккаунта; хранение через settings / `ADMIN_PASSWORD`. |
| Logout | Сброс сессии. |
| Гейты меню | **Клиенты** серые, пока не включён хотя бы один inbound-протокол. **Гео / IP** серые, пока нет ни одной exit-ноды. |

---

## Monitoring

### Обзор (`overview`)

| Фича | Описание |
|------|----------|
| Дашборд | Сводка сервисов, пиров, exits, поток трафика. |
| nDPI health | Признак загруженного `xt_ndpi` (блоки DPI на AWG/WG). |
| Быстрый статус | Контейнеры / ключевые процессы через host-agent. |

### Журнал маршрутов (`routing` → nav «Логи»)

| Фича | Описание |
|------|----------|
| События | Разбор логов/событий sing-box / Clash для отладки политики. |
| Live connections | При настроенном Clash API — текущие соединения. |
| Окно «с» | `ROUTING_LIVE_SINCE_MINUTES` — как далеко назад считать live. |

### Трафик (`traffic`)

| Фича | Описание |
|------|----------|
| Объёмы | По интерфейсам (AWG/WG exit, VLESS exit ledger) и клиентам. |
| Top sites / история | Сайты и внешние IP (подсказки маршрутов, диагностика). |
| Очистка статистики | По клиенту: sites / dest / traffic / all. |
| Stats API | Счётчики без выгрузки секретов. |

### Карта (`geomap`)

| Фича | Описание |
|------|----------|
| Enter / exits / клиенты | Маркеры по публичным IP (geo enrichment), рёбра туннелей и клиентских путей. |
| Online / offline | Онлайн-клиенты на карте; офлайн скрыты (иначе stale `real_ip` перекрывает enter). |
| Кластеры | Группировка близких клиентов; клик раскрывает. |
| Неhealthy exit | Серый маркер / ребро `tunnel-off` при мёртвом туннеле. |
| Режим | Сохраняется в `localStorage` (`tunnel-ops-geomap-mode`). |

---

## Config

### Клиенты (`clients`)

| Фича | Описание |
|------|----------|
| Пиры AWG / WG / VLESS | Список, создание, правка, удаление; только включённые протоколы. |
| Иконки устройств | computer / server / router / phone в таблице и карточке. |
| Конфиг / QR | Amnezia `.conf` / `vpn://`, plain WG, `vless://` + QR. |
| Reissue | Перевыпуск ключей / URI без смены VPN IP (где применимо). |
| Карточка клиента | Exit, full-tunnel, персональные маршруты, блоки, rate limit, top sites, история IP. |
| ACL (AWG/WG) | Peer isolation (Настройки), флаг «админ», опциональный LAN (`ENABLE_LAN_ACCESS`). |
| Multi-LAN | Несколько gateway/CIDR; клиент привязывается к gateway (роутер/сервер объявляет LAN). |
| VLESS-специфика | `vpn_ip` из пула, политики по `auth_user`; rate limit по публичному IP; session share; LAN/admin VIP пока нет. |
| LLM route suggest | Опционально: подсказка маршрутов по истории (ключ в Настройках → LLM). |
| clientsTable sync | `python -m app.clients.clients_table_sync` (host cron: `sync-clients-table.sh`). |

Протоколы inbound включаются из **Настройки → Клиенты VPN** (см. [CONFIGURATION §2](CONFIGURATION.md#2-клиенты-vpn-протоколы)).

### Выходные ноды (`exits`)

| Фича | Описание |
|------|----------|
| Каталог | Список exits, статус туннеля, endpoint (IP/DDNS), цвет на карте. |
| SSH provision | Установка/обновление exit (предпочтительно ключ; password — fallback). |
| Туннель enter↔exit | **AWG / WG / VLESS+Reality**; секреты в `secrets/exits/*.json` (at-rest wrap при `SECRETS_KEY` / `SESSION_SECRET`). |
| Connection / keys | Модалка: endpoint, address, private key enter, SSH key (placeholder «уже сохранён»). |
| Host health | На **Сервер**: OS/kernel/uptime, apt updates, Docker-контейнеры exit, refresh-иконка. |
| Update pills | Подсказка обновления образа контейнера на exit (сравнение тега ↔ upstream). |
| DDNS | DuckDNS updater на exit или external hostname. |
| Speedtest | Direct или выбранный exit: ↓/↑ Cloudflare, пинг/джиттер Clash API (или ICMP). |
| Path-check | Проверка пути до exit (ping + throughput). |
| Harden | Allowlist вроде `ENTER_PUBLIC_IP` на UDP/TCP listen exit. |
| Delete | Rollback enter + remote teardown при наличии SSH secrets. |

---

## Routing

### Гео и домены (`geo`)

Отдельной вкладки **Домены** больше нет: geo-blocked domains и **domain_routes** живут в одном экране **Гео**.

| Фича | Описание |
|------|----------|
| Geo-список | Домены → default exit (или direct при политике geo). |
| Domain routes | Строки «домен → конкретный exit»; merge/split с geo-списком в UI. |
| Import / export | JSON geo+routes. |
| Пресеты | Готовые наборы доменов (route presets). |
| **DPI bypass** | Модалка: список доменов + режим TLS **record fragment** (`tls_record_fragment` в sing-box). Опционально **exit** для тех же доменов (route после route-options). Полезно, когда сайт идёт **direct**, но DPI режет ClientHello. |
| Apply | Патч `routing.json` + regenerate admin rules в sing-box. |

Порядок в apply: **DPI route-options → client routes → LAN bypass → … → terminating routes**.

### IP CIDR (`ip-cidr`)

| Фича | Описание |
|------|----------|
| Правила по IP/CIDR | Назначение: direct / block / конкретный exit. |
| Именованные наборы | Удобные ярлыки в UI. |
| Apply | Патч политики sing-box без ручного JSON. |

### Персональные маршруты клиента

| Фича | Описание |
|------|----------|
| Client routes | Домены/CIDR на одного пира поверх глобальных (AWG/WG — `source_ip_cidr`; VLESS — `auth_user`). |
| Full-tunnel | Весь трафик клиента на выбранный exit. |
| Suggest | Эвристики + опциональный LLM по top sites / dest history. |

---

## System

### Сервер (`health`)

| Фича | Описание |
|------|----------|
| Карточки стека | vpn-core, sing-box, AdGuard, tunnel-ops, Amnezia, nDPI… |
| Host OS / apt | Версия ОС, число обновляемых пакетов. |
| Component update | Обновление Python/React образа admin, sing-box, AdGuard (через host-script + changelog pills). |
| **Exit cards** | Remote probe: uptime, OS, kernel, apt, Docker rows (`Up …`), refresh, update badge. |
| Диагностика | host-agent / inspect без raw `docker.sock`. |

### Firewall (`firewall`)

| Фича | Описание |
|------|----------|
| UFW rules | Список, add/delete allow\|deny, proto/port/source/comment. |
| Policies | Политики цепочек. |
| Docker / NAT overview | Снимок iptables DOCKER-USER / NAT для диагностики publish. |
| Apply | Через host-agent (не shell из браузера). |

### DNS (ссылка AdGuard)

Не вкладка SPA: пункт меню открывает UI AdGuard (`ADGUARD_UI_URL`, обычно `http://ADGUARD_VIP:3000/`).

### Настройки (`settings`)

| Фича | Описание |
|------|----------|
| Клиенты VPN (протоколы) | Вкл/выкл AmneziaWG 3.x, WireGuard, VLESS+Reality; listen-порт, endpoint, DNS, SNI/dest; busy-порты в UI. |
| Сеть | Kill-switch `fail_closed`; peer isolation; LAN access flag (env `ENABLE_LAN_ACCESS`). |
| LLM | `api_base` / `api_key` / `model` для route suggest; test connection. |
| Пароль / язык | Учётная запись админки. |
| Backup / restore | Экспорт/импорт архива (admin JSON + опционально Amnezia conf/keys). Архив чувствительный. |
| Apply jobs | Хостовые скрипты через allowlist agent. |

---

## Протоколы enter (детали)

Плагины независимы: выключение AWG/VLESS не роняет admin / sing-box / vpn-core.

| Протокол | Listen | Применение |
|----------|--------|------------|
| **AmneziaWG 3.x** | UDP + Jc/Jmin/… | Контейнер `amnezia-awg2`, conf в `amnezia/awg/` |
| **WireGuard** | UDP | Том/стек Amnezia (`wg-plain`); сначала включите AWG |
| **VLESS + Reality** | TCP (default **443**) | Inbound в `sing-box-router` + ufw / publish / `vless-tcp-map` |

Клиентский VLESS ≠ exit VLESS: пиры enter — `clients/`; туннель enter→exit — `exits/exit_vless.py`.

**nDPI:** AWG/WG через `xt_ndpi` в netns; у VLESS те же чипы UI, но matchers портов/протоколов в sing-box (полного DPI Reality на enter нет).

**DPI bypass (TLS fragment)** — не nDPI: это sing-box `route-options` на выбранные домены (см. Гео).

---

## Доступ, ACL и безопасность продукта

| Фича | Описание |
|------|----------|
| Peer isolation | Клиенты не видят друг друга (iptables в netns). |
| Admin flag | Клиент получает доступ к ADMIN_VIP / админским сервисам. |
| LAN ACL | При `ENABLE_LAN_ACCESS=1`: gateway объявляет CIDR; allow-list VPN IP; LAN bypass rules в sing-box + `access-policy.sh`. |
| Host-agent | Только allowlist `exec`/`inspect`/`scripts` — без raw `docker.sock` в admin. |
| Secrets wrap | Exit SSH/private keys at-rest (`SECRETS_KEY` или fallback `SESSION_SECRET`). |
| Kill-switch | `fail_closed` в `routing.json`: мёртвый exit → `reject`, без утечки в `direct`. |
| Harden exit | Listen exit только с enter IP (`ENTER_PUBLIC_IP` / auto). |

---

## DNS (AdGuard)

- AdGuard Home — DNS клиентов AWG/WG на VPN VIP.
- UI AdGuard / тома `adguard/`; VIP/DNAT при bootstrap.
- VLESS клиенты обычно используют DNS из своего клиента / URI (не обязательно AdGuard VIP).

---

## Карта «вкладка → код»

| UI tab | Frontend | Backend |
|--------|----------|---------|
| login | `web/src/LoginPage.tsx` | `api/spa.py`, `auth.py` |
| overview | `tabs/overview/` | `api/overview.py` |
| routing (логи) | `tabs/routing/` | `api/routing.py`, `services/routing_events_parse.py` |
| traffic | `tabs/traffic/` | `api/traffic.py`, `traffic/` |
| geomap | `tabs/geomap/` | `traffic/geomap.py`, `traffic/dest_geo.py` |
| clients | `tabs/clients/` | `api/clients.py`, `clients/` |
| exits | `tabs/exits/` + `modals/Exit*` | `api/exits.py`, `exits/`, `services/exits_ops.py` |
| ip-cidr | `tabs/ipCidr/` | `api/routing.py`, `routing/` |
| geo | `tabs/geo/` + `DpiBypassModal` | `api/geo.py`, `routing/dpi_bypass.py`, `routing/` |
| health | `tabs/health/` | `traffic/system_health.py`, `exits/exit_host_health.py` |
| firewall | `tabs/firewall/` | host firewall ops via agent |
| settings | `tabs/settings/` + `ProtocolModal` | `api/settings_routes.py`, `protocols/`, `backup/` |

---

## См. также

- [STACK.md](STACK.md) — технологии и поток React → API → host  
- [CONFIGURATION.md](CONFIGURATION.md) — env, тома, порты, DPI, firewall, бэкап  
- [THIRD_PARTY.md](THIRD_PARTY.md) — сторонние компоненты  
- [AGENTS.md](../AGENTS.md) — куда класть новый код  
