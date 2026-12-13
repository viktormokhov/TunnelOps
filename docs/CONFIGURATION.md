# Настройка TunnelOps

После установки по [SETUP.md](../SETUP.md) стек уже работает без inbound VPN. Ниже — как настроить протоколы, клиентов, маршруты, DPI, exits, firewall и безопасность.

Справочники: [FEATURES.md](FEATURES.md) (что есть в UI), [STACK.md](STACK.md) (технологии), [THIRD_PARTY.md](THIRD_PARTY.md) (лицензии).

---

## 1. Первый вход

1. Откройте админку через SSH-туннель (`ssh -L 8088:127.0.0.1:8088 …` → `http://127.0.0.1:8088`) или `http://ADMIN_VIP:8088`. WAN только если временно `ADMIN_BIND=0.0.0.0`.
2. Пароль — `ADMIN_PASSWORD` из `.env`.
3. Смените пароль в меню аккаунта, когда будете готовы закрыть WAN-доступ.

С WAN админка доступна для bootstrap. ACL «админ с VPN» режет только трафик с VPN-интерфейсов, не HTTP с интернета.

---

## 2. Клиенты VPN (протоколы)

**Настройки → Клиенты VPN**

| Протокол | Назначение | Примечание |
|----------|------------|------------|
| **AmneziaWG 3.x** | Телефоны / ПК (приложение Amnezia) | Контейнер `amnezia-awg2`; протокол/tools — 3.x; UDP + ufw |
| **WireGuard** | Plain WG (роутеры, stock-клиенты) | Том/контейнер AmneziaWG — сначала включите AmneziaWG |
| **VLESS + Reality** | v2rayN / Nekobox и т.п. | Inbound в enter sing-box; TCP + Reality; `vless://` / QR |

В модалке протокола:

- **Включить для клиентов** — Save с «вкл» запускает apply (AWG: образ/контейнер/UDP; VLESS: Reality-ключи → ufw TCP → проброс на host → inbound sing-box).
- **Listen port** — под полем список «Занято на enter». Busy-порт сохранить нельзя. Default VLESS: **443**.
- **Адрес сервера для клиентов** — `Endpoint` / host в URI (публичный IP или домен).
- **DNS primary / secondary** — для AWG/WG (часто `ADGUARD_VIP`).
- **VLESS** — **SNI / server_name** (пресеты + ручной ввод); **Reality dest** (пусто → `SNI:443`).

После успешного apply вкладка **Клиенты** активна.

---

## 3. Клиенты

**Клиенты → создать**

1. Выберите тип туннеля (только включённые протоколы).
2. Укажите имя (иконку устройства) → **Создать**.
3. Скачайте / скопируйте конфиг или QR:
   - **Amnezia** — `.conf` / `vpn://` / QR
   - **WireGuard** — plain `.conf`
   - **VLESS** — `vless://…` / QR; опционально «разрешить шаринг» (иначе один URI ≈ одно устройство)

Дальше по клиенту:

- **AWG/WG** — алиас, блоки протоколов/сайтов (nDPI), rate limit (`tc` на `awg0`), персональные маршруты, LAN/admin ACL по VPN IP.
- **VLESS** — свой `vpn_ip` из пула `VPN_SUBNET` (учёт/UI), алиас, exit/маршруты/блоки сайтов и портов через `auth_user` в sing-box, top sites, история внешних IP, rate limit по **текущему публичному IP** на egress. Handshake/реальный IP — Clash user / TCP на Reality-порту. Выключенный клиент убирается из inbound users. **LAN / доступ к админке по VIP** для VLESS пока нет.

---

## 3a. nDPI, трафик и лимиты

**nDPI (AWG/WG).** Bootstrap ставит модуль `xt_ndpi` (`install-ndpi.sh`). Блоки с карточки клиента → `traffic-blocks.iptables` → `install-ndpi-blocks.sh` в netns Amnezia. Без `xt_ndpi` DPI-чипы не сработают — смотрите карточку nDPI на **Сервер** / обзоре.

**VLESS «как nDPI».** Те же чипы в UI, но без `xt_ndpi`: sing-box режет по портам/протоколам (`auth_user`).

**Rate limit.** AWG/WG — `tc` на `awg0` по VPN IP. VLESS — на egress по текущему реальному IP клиента.

**Трафик / top sites.** Вкладка «Трафик»; в карточке клиента — top sites и история внешних IP. Можно очистить stats по scope.

**Kill-switch (`fail_closed`).** Настройки → Сеть: мёртвый exit → `reject` (без утечки в `direct`). Значение в `routing.json`.

---

## 3b. LAN ACL и peer isolation

**Настройки → Сеть и доступ**

- **Клиенты не видят друг друга** — peer isolation.
- **`ENABLE_LAN_ACCESS=1`** в env — в карточке клиента появляются LAN / admin:
  - gateway (обычно роутер/сервер в VPN) объявляет **LAN CIDR**;
  - allow-list VPN IP, которым разрешён доступ в эту LAN;
  - несколько LAN одновременно (разные gateway);
  - apply: `ensure-lan-access.sh` / `access-policy.sh` + LAN bypass rules в sing-box (чтобы LAN не уезжала в exit).

Скрипты: `host-scripts/scripts/ensure-lan-access.sh`, `ensure-wg-plain.sh`, `wg-plain-cmd.sh`.

---

## 3c. DPI bypass (TLS fragment)

**Гео → DPI bypass** (не путать с nDPI-блоками приложений).

| Параметр | Смысл |
|----------|--------|
| Mode | `off` / `record` (`tls_record_fragment` в sing-box). Legacy `fragment` нормализуется в `record`. |
| Domains | Один домен на строку: `example.com` → host + www + `.example.com`; `.cdn.example` — только suffix. |
| Exit (опц.) | Дополнительный `route` на те же домены через выбранный exit (после route-options). |

Когда включать: сайт идёт **direct** (или короткий путь), но DPI режет TLS ClientHello.  
Если весь видеотрафик уже гоните через exit — fragment на CDN часто не нужен и может мешать; достаточно domain route / geo.

Apply кладёт DPI **до** client_route / terminating rules (`services/apply.py`).

---

## 4. Выходные ноды

**Выходные ноды**

1. Добавьте ноду (SSH provision или правка connection). Протоколы exit: AWG, WireGuard или **VLESS + Reality** (outbound enter→exit ≠ клиентский VLESS inbound).
2. Дождитесь handshake / статуса OK; при необходимости откройте **ключи / connection**.
3. Задайте **default exit** и сохраните/примените.

Пока нет exit — **Гео / IP** в меню серые.

Опционально:

- `ENTER_PUBLIC_IP` — allowlist harden на exit.
- DuckDNS: hostname + token при provision → cron updater на exit.
- **Сервер**: remote health (OS, apt, Docker, refresh).
- Speedtest / path-check с вкладки exits.

Секреты exit (`private_key`, SSH key, DDNS token) пишутся в `sing-box/admin/secrets/exits/` с at-rest wrap (`SECRETS_KEY` или `SESSION_SECRET`). В API/UI private key не отдаётся целиком — только факт «уже сохранён».

---

## 5. Маршруты и geo

| Раздел | Что делает |
|--------|------------|
| **Гео** | Geo-blocked domains + **domain → exit**; DPI bypass; import/export |
| **Маршруты IP** | CIDR → exit / direct / block |
| **Клиент → маршруты** | Персональные домены/CIDR и full-tunnel |
| **Карта** | Визуализация enter / exit / клиентов |

После правок — сохранить/применить на экране (sing-box пересобирает конфиг).

**Пресеты / LLM.** Пресеты доменов из каталога route presets. LLM (Настройки): base URL, key, model → подсказки маршрутов по истории клиента (`/api/clients/{ip}/route-suggest`).

---

## 5a. Speedtest

**Выходные ноды → Speedtest**

| Что | Как меряется |
|-----|----------------|
| Пинг / джиттер | Clash API delay на outbound (fallback: ICMP на `tunnel_probe_target`, обычно `1.1.1.1`) |
| ↓ / ↑ | curl к `speed.cloudflare.com` (`__down` / `__up`) |
| Direct / AWG·WG exit | curl с `--interface` (или default route для Direct) |
| VLESS exit | эфемерный SOCKS→outbound в `sing-box-router` + curl через SOCKS |

Размер зонда 5–100 МБ. Cloudflare `__down?bytes=100000000` → 403, поэтому 100 МБ качается как 99 999 999 байт. Таймаут curl растёт с N.

---

## 6. Firewall (UI)

**Система → Firewall**

- Просмотр и правка **ufw** (allow/deny, proto, port, source, comment).
- Обзор Docker/NAT iptables для диагностики publish.
- Изменения идут через host-agent.

Чеклист портов enter:

| Порт | Когда |
|------|--------|
| TCP `ADMIN_PORT` на `127.0.0.1` | SSH `-L` / VPN VIP; не на WAN |
| UDP listen Amnezia | После включения AmneziaWG |
| UDP listen WireGuard | После включения WireGuard |
| TCP listen VLESS (дефолт 443) | После включения VLESS + Reality |
| SSH enter / exit | По вашей политике |

Apply Amnezia/VLESS сам открывает listen-порт в **ufw** и пробрасывает на netns `vpn-core`. Занятый порт UI/API отклонит. Security group облака иногда нужно открыть вручную.

---

## 7. DNS и AdGuard

- DNS для AWG/WG — в протоколах (обычно `ADGUARD_VIP`).
- UI AdGuard: пункт меню / ссылка в Настройках (`ADGUARD_UI_URL`).
- Первый логин AdGuard после greenfield: см. SETUP (часто `admin` / `changeme`).
- При смене VIP — `patch-adguard-config.py`.

---

## 8. Host-agent и обновления

**Host-agent.** `tunnel-ops` монтирует unix-sock allowlist-агента (`to-host-agent.py` / `tunnel-ops-agent.service`): `exec` / `inspect` / `restart` / `logs` на свои контейнеры и whitelist host-скриптов. Raw `/var/run/docker.sock` в админку не пробрасывается.

**Сервер → updates.** Пills на карточках: обновление React/Python admin, sing-box, AdGuard, nDPI rebuild. Скрипт `update-component.sh` (опционально `TUNNEL_OPS_GIT_ADMIN` для второго дерева с Dockerfile).

**Watchers.** Bootstrap ставит systemd units: recreate sing-box/admin при рестарте Amnezia; sync `clientsTable`.

---

## 9. Закрытие WAN-админки

1. Подключитесь клиентом с правом админа.
2. Убедитесь, что открывается `http://ADMIN_VIP:8088` или SSH `-L`.
3. `ADMIN_BIND=127.0.0.1` в `.env` / compose (не `0.0.0.0`).
4. Дальше — только SSH `-L` или VPN VIP.

HTTPS на админку не обязателен: трафик уже внутри туннеля.

---

## 10. Переменные окружения (кратко)

См. `.env.example` / `admin/.env.example`:

| Переменная | Назначение |
|------------|------------|
| `ADMIN_PASSWORD` / `SESSION_SECRET` | Вход и подпись сессии |
| `SECRETS_KEY` | At-rest wrap секретов exit (иначе `SESSION_SECRET`) |
| `ADMIN_BIND` / `ADMIN_PORT` | Publish админки |
| `VPN_SUBNET`, `ADMIN_VIP`, `ADGUARD_VIP`, `WG_PLAIN_VIP` | Клиентская сеть / VIP |
| `ENABLE_LAN_ACCESS` | UI + apply LAN ACL |
| `ENTER_PUBLIC_IP` | Harden allowlist на exit |
| `CLASH_API_URL` / `CLASH_API_SECRET` | Журнал / live / VLESS sessions (**только ASCII** в строке значения) |
| `EXIT_AWG_IMAGE` / `EXIT_SINGBOX_IMAGE` | Образы на exit при provision / health compare |
| LLM_* / `llm_settings.json` | Route suggest (UI Настройки перекрывает env) |

Endpoint / порт / DNS / SNI — в UI → Клиенты VPN (`protocols.json`), не в env.

---

## 11. Бэкап

**Настройки → Бэкап и восстановление**

- **Скачать бэкап** — routing/clients/protocols, VLESS peers/keys, secrets metadata, опционально Amnezia conf/keys (хранить отдельно, не в git).
- **Восстановить** — необратимо; только на понятном снимке.

Живые данные на диске:

- `sing-box/admin/` — clients, routing, protocols, VLESS, secrets, access policy  
- `amnezia/awg/` — `awg0.conf`, `wg-plain.conf`, `awg-exit*.conf`, ключи  

---

## 12. Типичные проблемы

| Симптом | Что проверить |
|---------|----------------|
| «Клиенты» серые | Включён ли протокол и apply дошёл до «Готово» |
| Гео / IP серые | Есть ли хотя бы одна выходная нода |
| Клиент AWG/WG не коннектится | UDP в firewall/SG, `Endpoint`, `amnezia-awg2`, `docker ps` |
| Клиент VLESS не коннектится | TCP ufw/SG, `vless-tcp-map` или publish, SNI/dest, inbound после apply |
| VLESS handshake/IP пустые | TCP на Reality-порту; выключенный пир offline; sticky last-seen после долгого offline |
| Видео/сайт «висит» на direct | DPI bypass (Гео) и/или domain route на exit; не смешивайте широкий fragment на CDN без нужды |
| nDPI-чипы не режут | `lsmod \| grep xt_ndpi`, `install-ndpi.sh`, apply блоков, `amnezia-awg2` up |
| LAN не доступна | `ENABLE_LAN_ACCESS=1`, gateway+CIDR, allow-list, `ensure-lan-access.sh` |
| Exit health пустой / «no secrets» | Заполните SSH/keys в connection; probe идёт по secrets |
| Admin «docker denied» / script FAIL | `systemctl status tunnel-ops-agent`, sock смонтирован в `tunnel-ops` |
| Обзор 500 | `CLASH_API_*` без кириллицы в той же строке, что значение |
| WireGuard нельзя включить | Сначала AmneziaWG |
| Второй девайс с тем же VLESS URI | Без «шаринга» так задумано; новый клиент или включить шаринг |

---

## См. также

- [SETUP.md](../SETUP.md) — установка с нуля  
- [FEATURES.md](FEATURES.md) — покрытие фич по вкладкам UI  
- [STACK.md](STACK.md) — стек и поток React → API → host  
- [README.md](../README.md) — обзор проекта  
- `.env.example` — переменные окружения  
