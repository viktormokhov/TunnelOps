# Настройка TunnelOps

После установки по [SETUP.md](../SETUP.md) стек уже работает без inbound VPN. Ниже — как настроить протоколы, клиентов, маршруты и безопасность.

Справочники: [FEATURES.md](FEATURES.md) (что есть в UI), [STACK.md](STACK.md) (технологии), [THIRD_PARTY.md](THIRD_PARTY.md) (лицензии).

## 1. Первый вход

1. Откройте админку через SSH-туннель (`ssh -L 8088:127.0.0.1:8088 …` → `http://127.0.0.1:8088`) или `http://ADMIN_VIP:8088`. WAN только если временно `ADMIN_BIND=0.0.0.0`.
2. Пароль — `ADMIN_PASSWORD` из `.env`.
3. Смените пароль в меню аккаунта, когда будете готовы закрыть WAN-доступ.

С WAN админка доступна для bootstrap. ACL «админ с VPN» режет только трафик с `awg0`, не HTTP с интернета.

## 2. Клиенты VPN (протоколы)

**Настройки → Клиенты VPN**

| Протокол | Назначение | Примечание |
|----------|------------|------------|
| **AmneziaWG 3.x** | Телефоны / ПК (приложение Amnezia) | Контейнер технически зовётся `amnezia-awg2`; протокол/tools — 3.x; UDP + ufw |
| **WireGuard** | Plain WG (роутеры, stock-клиенты) | Сейчас использует том/контейнер AmneziaWG — сначала включите AmneziaWG |
| **VLESS + Reality** | Клиенты v2rayN / Nekobox и т.п. | Inbound в enter sing-box; TCP + Reality; выдача `vless://` / QR |

В модалке протокола:

- **Включить для клиентов** — чекбокс; Save с «вкл» запускает apply (AWG: образ/контейнер/UDP; VLESS: Reality-ключи → ufw TCP → проброс на host → inbound sing-box).
- **Listen port (UDP/TCP)** — под полем список «Занято на enter». Busy-порт сохранить нельзя. Default VLESS: **443** (если занят — выберите другой, напр. 8443).
- **Адрес сервера для клиентов** — `Endpoint` / host в URI (публичный IP или домен). На доступ к админке не влияет.
- **DNS primary / secondary** — для AWG/WG (часто `ADGUARD_VIP`).
- **VLESS** — **SNI / server_name** (пресеты + ручной ввод); **Reality dest** (пусто → `SNI:443`).

После успешного apply вкладка **Клиенты** активна.

## 3. Клиенты

**Клиенты → создать**

1. Выберите тип туннеля (только включённые протоколы).
2. Укажите имя → **Создать**.
3. Скачайте / скопируйте конфиг или QR:
   - **Amnezia** — `.conf` / `vpn://` / QR для приложения Amnezia
   - **WireGuard** — plain `.conf`
   - **VLESS** — URI `vless://…` / QR (v2rayN, Nekobox и т.п.); опционально «разрешить шаринг» (иначе один URI ≈ одно устройство)

Дальше по клиенту:

- **AWG/WG** — алиас, блоки протоколов/сайтов (nDPI), rate limit (`tc` на `awg0`), персональные маршруты, LAN/admin ACL по VPN IP.
- **VLESS** — свой `vpn_ip` из пула `10.8.1.0/24` (учёт/UI), алиас, exit/маршруты/блоки сайтов и портов через `auth_user` в sing-box, top sites, история внешних IP, rate limit по **текущему публичному IP** на egress (не `tc` на `awg0`). Handshake/реальный IP — по TCP ESTABLISHED на Reality-порту. Выключенный клиент убирается из inbound users. **LAN / доступ к админке по VIP** для VLESS по-прежнему нет (нужен был бы отдельный netns/путь в awg0).

## 3a. nDPI, трафик и лимиты

**nDPI (AWG/WG).** Bootstrap (`compose-bootstrap.sh`) ставит модуль `xt_ndpi` на хост (`install-ndpi.sh`). Блокировки с вкладки клиента пишутся в `sing-box/admin/traffic-blocks.iptables` и применяются в netns Amnezia скриптом `install-ndpi-blocks.sh` (через host-agent). Без загруженного `xt_ndpi` остаются только disable-клиента / простые DROP, DPI-чипы не сработают — смотрите «здоровье» nDPI на обзоре.

**VLESS «как nDPI».** Те же чипы в UI, но без `xt_ndpi`: sing-box режет по портам/протоколам (`auth_user`). Полный DPI трафика Reality-клиента на enter нет.

**Rate limit.** AWG/WG — `tc` на `awg0` по VPN IP. VLESS — шейпинг/лимит на egress по текущему реальному IP клиента (меняется при смене сети).

**Трафик / top sites.** Вкладка «Трафик» — объёмы по интерфейсам и клиентам. У клиента — top sites и история внешних IP (для подсказок маршрутов и диагностики).

**ACL.** Peer isolation («клиенты не видят друг друга») — в Настройки → Сеть. Флаг «админ» и доступ в домашнюю сеть (LAN) + CIDR — в **карточке клиента** при `ENABLE_LAN_ACCESS=1` (`ensure-lan-access.sh` / `apply-access-policy.sh`).

**Host-agent.** `tunnel-ops` монтирует только unix-sock allowlist-агента (`to-host-agent.py` / `tunnel-ops-agent.service`): `exec`/`inspect`/`restart`/`logs` на свои контейнеры и whitelist host-скриптов. Raw `/var/run/docker.sock` в админку не пробрасывается.

**Kill-switch (`fail_closed`).** В Настройки → Сеть: если default/назначенный exit мёртв, маршруты на него становятся `reject` (без утечки в `direct`). Выключение — fallback в `direct`. Значение в `routing.json`.

**Speedtest.** Вкладка «Выходные ноды» → Speedtest: маршрут (Direct / exit), размер зонда 5–100 МБ, спидометры ↓/↑/пинг.

| Что | Как меряется |
|-----|----------------|
| Пинг / джиттер | Clash API delay на outbound (fallback: ICMP на `1.1.1.1`) |
| ↓ / ↑ | curl к `speed.cloudflare.com` (`__down` / `__up`) |
| Direct / AWG·WG exit | curl с `--interface` (или default route для Direct) |
| VLESS exit | эфемерный SOCKS→outbound в `sing-box-router` + curl через SOCKS |

Размер ↑ — ровно N МБ; ↓ — до N МБ (Cloudflare `__down?bytes=100000000` отвечает 403, поэтому 100 МБ качается как 99 999 999 байт). Большой зонд на медленном канале дольше — таймаут curl растёт с N.

## 4. Выходные ноды

**Выходные ноды**

1. Добавьте ноду (SSH provision или ручной туннель — как в UI). Протоколы exit: AWG, WireGuard или **VLESS + Reality** (отдельный outbound enter→exit, не путать с клиентским VLESS inbound).
2. Дождитесь handshake / статуса OK.
3. Задайте **default exit** при необходимости и нажмите сохранить/применить.

Пока нет ни одной exit-ноды, пункты «Маршруты IP / домены / Гео» в меню серые.

Опционально: `ENTER_PUBLIC_IP` в `.env` — allowlist для harden скриптов на exit (иначе берётся endpoint из протоколов или автоопределение).

## 5. Маршруты и geo

| Раздел | Что делает |
|--------|------------|
| **Маршруты по доменам** | Домен → выбранный exit (или direct) |
| **Маршруты IP** | CIDR → exit |
| **Гео-блокировки** | Списки доменов / правила geo (reject или туннель) |
| **Клиент → маршруты** | Персональные домены/CIDR поверх глобальных |

После правок применяйте сохранение в соответствующем экране (sing-box пересобирает конфиг).

## 6. Сеть и доступ

**Настройки → Сеть и доступ**

- **Клиенты не видят друг друга** — peer isolation.
- При `ENABLE_LAN_ACCESS=1` — в карточке клиента: CIDR домашней сети и тумблер LAN / admin.

Скрипты на хосте: `host-scripts/scripts/ensure-lan-access.sh`, `apply-access-policy.sh`.

## 7. DNS и AdGuard

- DNS для клиентов задаётся в протоколах (обычно `ADGUARD_VIP`).
- UI AdGuard: ссылка в Настройках (по умолчанию `http://ADGUARD_VIP:3000/`).
- Первый логин AdGuard после greenfield: см. SETUP (часто `admin` / `changeme`).

## 8. Firewall (чеклист)

| Порт | Когда |
|------|--------|
| TCP `ADMIN_PORT` на `127.0.0.1` | SSH `-L` / VPN VIP; не на WAN |
| UDP listen Amnezia (напр. 997) | После включения AmneziaWG |
| UDP listen WireGuard (напр. 51820 / 995) | После включения WireGuard |
| TCP listen VLESS (дефолт 443) | После включения VLESS + Reality (ufw + проброс на хост) |
| SSH enter / exit | По вашей политике |

Apply Amnezia/VLESS сам открывает listen-порт в **ufw** и пробрасывает его на netns `vpn-core` (для VLESS — docker publish или контейнер `vless-tcp-map`). Занятый порт UI/API отклонит. На security group облака порт иногда нужно открыть вручную.

## 9. Закрытие WAN-админки

1. Подключитесь клиентом с правом админа.
2. Убедитесь, что открывается `http://ADMIN_VIP:8088` или SSH `-L`.
3. `ADMIN_BIND=127.0.0.1` в `.env` / compose (не `0.0.0.0`).
4. Дальше — только SSH `-L` или VPN VIP.

HTTPS на админку не обязателен: трафик уже внутри туннеля.

## 10. Бэкап

**Настройки → Бэкап и восстановление**

- **Скачать бэкап** — конфиг, клиенты, списки, ключи AWG, `vless_clients.json` / `vless_reality_keys.json` (хранить отдельно, не в git).
- **Восстановить** — необратимо; делайте только на понятном снимке.

Живые данные на диске:

- `sing-box/admin/` — clients, routing, protocols, VLESS peers/keys, keys metadata  
- `amnezia/awg/` — `awg0.conf`, `wg-plain.conf`, ключи сервера  

## 11. Типичные проблемы

| Симптом | Что проверить |
|---------|----------------|
| «Клиенты» серые | Включён ли хотя бы один протокол и apply дошёл до «Готово» |
| Маршруты / geo серые | Есть ли хотя бы одна выходная нода |
| Клиент AWG/WG не коннектится | UDP в firewall, `Endpoint`, контейнер `amnezia-awg2`, `docker ps` |
| Клиент VLESS не коннектится | TCP в ufw/security group, `docker ps` есть `vless-tcp-map` или publish `:PORT`, SNI/dest, `endpoint_host`, inbound в sing-box после apply |
| VLESS handshake/реальный IP пустые | Клиент должен держать TCP на Reality-порту; выключенный пир не показывается online; sticky last-seen сбрасывается после долгого offline |
| WG real IP «не как у соседа» | Смотрите свежесть handshake: у протухшего пира endpoint — последний известный, не текущий WAN |
| Второй девайс с тем же VLESS URI отваливается | Так задумано без «разрешить шаринг»; иначе создайте нового клиента или включите шаринг |
| Админка 500 на обзоре | `CLASH_API_*` в `.env` без кириллицы в той же строке, что значение |
| WireGuard нельзя включить | Сначала AmneziaWG (зависимость от контейнера) |
| nDPI-чипы не режут трафик | `lsmod \| grep xt_ndpi`, `install-ndpi.sh`, apply блоков, контейнер `amnezia-awg2` up |
| Admin «docker denied» / script FAIL | `systemctl status tunnel-ops-agent`, sock `/opt/tunnel-ops-host/agent.sock` смонтирован в `tunnel-ops` |

## См. также

- [SETUP.md](../SETUP.md) — установка с нуля  
- [FEATURES.md](FEATURES.md) — покрытие фич по вкладкам UI  
- [STACK.md](STACK.md) — стек и поток React → API → host  
- [README.md](../README.md) — обзор проекта  
- `.env.example` — переменные окружения  
