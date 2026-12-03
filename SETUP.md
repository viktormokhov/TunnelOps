# TunnelOps — установка

Новый enter-node. Первый `compose up` поднимает `vpn-core`, админку, AdGuard и sing-box. Amnezia, WireGuard и VLESS+Reality включаются позже из админки.

После установки настройка UI (протоколы, клиенты, exits, маршруты): **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**.

## 0. Что нужно на VPS

| Требование | Зачем |
|------------|--------|
| Ubuntu 24.04+ (`amd64`), Docker Engine + Compose plugin | стек в `docker compose` |
| `/dev/net/tun` | AmneziaWG / WG / sing-box |
| Публичный IPv4 | клиенты и exit → enter |
| Открытый TCP `ADMIN_PORT` (дефолт 8088) | первый вход в админку с WAN; потом закрыть |
| Listen-порт из «Протоколы» | UDP (AWG/WG) или TCP (VLESS) — apply сам открывает ufw + проброс; на security group облака проверьте вручную |

`ADMIN_PORT` — в `.env` (оба файла), затем `docker compose up -d`. Порт Amnezia/WG/VLESS в env не пишется — только в UI → Клиенты VPN.

В `CLASH_API_URL` / `CLASH_API_SECRET` не пишите кириллицу в той же строке, что значение (ломает HTTP-заголовки).

## 1. Клон и init

```bash
git clone https://github.com/viktormokhov/TunnelOps.git tunnelops && cd tunnelops
bash init.sh
```

`init.sh` копирует `.env` / `admin/.env` и runtime из `*.example` (только если файла ещё нет), создаёт `amnezia/awg` и `adguard/work`.

В обоих `.env` обязательно:

| Переменная | Что поставить |
|------------|----------------|
| `ADMIN_PASSWORD` | пароль админки |
| `SESSION_SECRET` | длинная случайная строка |

Сеть из example на первом сервере можно не трогать. Endpoint/порт/DNS (и SNI для VLESS) — в UI (шаг 5), не в env.

Зачем `*.example` → рабочие файлы: в git только шаблоны; `config.json`, routing/clients/protocols и `AdGuardHome.yaml` в ignore (живой стейт). Без копии sing-box и AdGuard не стартуют.

## 2. Стек без VPN-протоколов

```bash
bash host-scripts/scripts/download-sing-box.sh   # нужен до compose (volume ./sing-box)
docker compose up -d --build
sudo bash host-scripts/scripts/compose-bootstrap.sh
```

Up: `vpn-core`, `sing-box-router`, `adguardhome`, `tunnel-ops`. `amnezia-awg2` ещё нет.

Роли контейнеров — в [README.md § Containers](README.md#containers). Кратко: `vpn-core` = сеть; остальное (кроме AdGuard) сидит в его netns; Amnezia — опциональный плагин.

Bootstrap один раз (нужен `vpn-core`): линкует клон в `/opt/tunnel-ops-host`, `/opt/tunnel-ops`, `/opt/sing-box` (без копий), ставит nDPI и systemd-watchers. Marker в `sing-box/.tunnel-ops-bootstrap-v1`.

AdGuard: `admin` / `changeme`. При смене VIP — `patch-adguard-config.py`.

## 3. Первый вход

`http://SERVER_IP:8088` + `ADMIN_PASSWORD`.

ACL режет только трафик с `awg0`; с WAN bootstrap-доступ открыт.

## 4. Вход клиентов

Настройки → **Клиенты VPN** (доступно: AmneziaWG 3.x · WireGuard · VLESS + Reality):

1. **AmneziaWG 3.x** — «Адрес сервера для клиентов» (публичный IP/домен), listen UDP, DNS → Save с «вкл». Apply поднимает контейнер `amnezia-awg2` (имя образа), публикует UDP, правит ufw.
2. **WireGuard** — plain WG; сейчас зависит от контейнера AmneziaWG (ключи/conf на его томе). Включайте после AmneziaWG.
3. **VLESS + Reality** — endpoint, TCP listen (по умолчанию 8443), SNI/`dest` → Save с «вкл». Apply генерирует Reality-ключи, открывает TCP в ufw, **пробрасывает порт на хост** (publish / `vless-tcp-map`), добавляет inbound в sing-box. Занятый порт сохранить нельзя. Клиентам — URI `vless://` / QR.

Порт из модалки apply поднимает сам; на панели облака (security group) при необходимости откройте его вручную. Клиенты — вкладка «Клиенты». Админка из туннеля: `http://$ADMIN_VIP:8088` (нужен AWG/WG-клиент с VIP; VLESS без VPN IP в ACL админки пока не участвует).

## 5. Выходы и закрытие WAN

1. Выходы — SSH provision, глобальный exit, «Сохранить и применить».
2. На своём клиенте включить «админ».
3. Убрать 8088 с WAN. LAN-UI только при `ENABLE_LAN_ACCESS=1`.

HTTPS для админки не нужен: туннель уже шифрует.

## 6. Дальше

1. [docs/CONFIGURATION.md](docs/CONFIGURATION.md) — протоколы, клиенты, exits, firewall, бэкап.
2. Закройте WAN `:8088`, когда админка открывается по `http://$ADMIN_VIP:8088`.

## 7. Dev (локально)

```bash
cd admin
poetry install   # или pip install -r requirements.txt
poetry run pytest -q
poetry run uvicorn app.main:app --reload --port 8088
```
