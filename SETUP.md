# TunnelOps — установка

Новый enter-node. Первый `compose up` поднимает `vpn-core`, админку, AdGuard и sing-box. Amnezia, WireGuard и VLESS+Reality включаются позже из админки.

После установки: **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)** (пошаговая настройка, DPI, LAN, firewall), **[docs/FEATURES.md](docs/FEATURES.md)** (полный каталог возможностей), **[docs/STACK.md](docs/STACK.md)** (технологии).

## 0. Что нужно на VPS

| Требование | Зачем |
|------------|--------|
| Ubuntu 24.04+ (`amd64`), Docker Engine + Compose plugin | стек в `docker compose` |
| `/dev/net/tun` | AmneziaWG / WG / sing-box |
| Публичный IPv4 | клиенты и exit → enter |
| TCP `ADMIN_PORT` на `ADMIN_BIND` (дефолт `127.0.0.1:8088`) | SSH-туннель или VPN VIP; WAN только если временно `ADMIN_BIND=0.0.0.0` |
| Listen-порт из «Протоколы» | UDP (AWG/WG) или TCP (VLESS) — apply сам открывает ufw + проброс; на security group облака проверьте вручную |

`ADMIN_PORT` — в `.env` (оба файла), затем `docker compose up -d`. Порт Amnezia/WG/VLESS в env не пишется — только в UI → Клиенты VPN.

В `CLASH_API_URL` / `CLASH_API_SECRET` не пишите кириллицу в той же строке, что значение (ломает HTTP-заголовки).

## 1. Клон и init

```bash
git clone https://github.com/viktormokhov/TunnelOps.git tunnelops && cd tunnelops
sudo bash install.sh    # интерактив: пароль/bind → sing-box → compose → bootstrap
```

`install.sh` вызывает `init.sh` (копия `*.example` → рабочие файлы, каталоги `amnezia/awg` / `adguard/work`), спрашивает `ADMIN_PASSWORD` / `SESSION_SECRET` / bind / порт, синхронизирует `.env` и `admin/.env`, качает sing-box, поднимает compose и (по желанию) `compose-bootstrap.sh`.

Только шаблоны без стека: `bash init.sh`.

Сеть из example на первом сервере можно не трогать. Endpoint/порт/DNS (и SNI для VLESS) — в UI, не в env.

Зачем `*.example` → рабочие файлы: в git только шаблоны; `config.json`, routing/clients/protocols и `AdGuardHome.yaml` в ignore (живой стейт). Без копии sing-box и AdGuard не стартуют.

## 2. Стек вручную (если без install.sh)

```bash
bash init.sh
# правь ADMIN_PASSWORD / SESSION_SECRET в .env и admin/.env
bash host-scripts/scripts/download-sing-box.sh
docker compose up -d --build
sudo bash host-scripts/scripts/compose-bootstrap.sh
```

Up: `vpn-core`, `sing-box-router`, `adguardhome`, `tunnel-ops`. `amnezia-awg2` ещё нет.

Роли контейнеров — в [README.md § Containers](README.md#containers). Кратко: `vpn-core` = сеть; остальное (кроме AdGuard) сидит в его netns; Amnezia — опциональный плагин.

Bootstrap один раз (нужен `vpn-core`): линкует клон в `/opt/tunnel-ops-host`, `/opt/tunnel-ops`, `/opt/sing-box` (без копий), ставит **nDPI** (`xt_ndpi` + `install-ndpi-blocks.sh` для блоков P2P/приложений на AWG/WG), host-agent (`tunnel-ops-agent`) и systemd-watchers. Marker в `sing-box/.tunnel-ops-bootstrap-v1`.

AdGuard: `admin` / `changeme`. При смене VIP — `patch-adguard-config.py`.

## 3. Первый вход

Host-agent (без `docker.sock` в tunnel-ops): `systemctl enable --now tunnel-ops-agent` после bootstrap; sock `/opt/tunnel-ops-host/agent.sock` → mount в admin.

Админка по умолчанию **не** на WAN. Доступ:

```bash
ssh -L 8088:127.0.0.1:8088 user@SERVER_IP
# браузер → http://127.0.0.1:8088  + ADMIN_PASSWORD
```

Или после AWG/WG: `http://$ADMIN_VIP:8088`. Временный WAN-bootstrap: в `.env` `ADMIN_BIND=0.0.0.0`, `compose up -d vpn-core`, войти, вернуть `127.0.0.1`.

## 4. Вход клиентов

Настройки → **Клиенты VPN** (доступно: AmneziaWG 3.x · WireGuard · VLESS + Reality):

1. **AmneziaWG 3.x** — endpoint, listen UDP, DNS → Save с «Включить для клиентов». Apply: контейнер `amnezia-awg2`, publish UDP, ufw.
2. **WireGuard** — plain WG на томе Amnezia; включайте после AmneziaWG.
3. **VLESS + Reality** — endpoint, TCP listen (default **443**; если занят Caddy — UI покажет busy, выберите другой), SNI/`dest` → Save с «вкл». Apply: Reality-ключи, ufw TCP, проброс на host (`vpn-core` publish или `vless-tcp-map`), inbound sing-box. Клиентам — `vless://` / QR.

Порт из модалки apply поднимает сам; security group облака при необходимости откройте вручную. Вкладка «Клиенты»: у VLESS есть `vpn_ip`, маршруты/блоки по `auth_user`, handshake/реальный IP; **LAN/admin по VIP** — только AWG/WG. Админка из туннеля: `http://$ADMIN_VIP:8088`.

## 5. Выходы и закрытие WAN

1. Выходы — SSH provision, глобальный exit, «Сохранить и применить».
2. На своём клиенте включить «админ».
3. Держать `ADMIN_BIND=127.0.0.1`. LAN-UI только при `ENABLE_LAN_ACCESS=1`.

HTTPS для админки не нужен: туннель уже шифрует.

## 6. Дальше

1. [docs/CONFIGURATION.md](docs/CONFIGURATION.md) — протоколы, клиенты, DPI bypass, multi-LAN, exits, Гео, Firewall, бэкап.
2. [docs/FEATURES.md](docs/FEATURES.md) — полный каталог фич по вкладкам; [docs/STACK.md](docs/STACK.md) — стек и архитектура админки.
3. `ADMIN_BIND=127.0.0.1` (compose publish только на loopback). Доступ: SSH `-L` или `http://$ADMIN_VIP:8088`.

## 7. Dev (локально)

```bash
cd admin
poetry install   # или pip install -r requirements.txt
poetry run pytest -q
poetry run uvicorn app.main:app --reload --port 8088

cd web && npm install && npm run dev   # Vite :5173 → proxy API :8088
```

Сборка UI в образ: multi-stage `admin/Dockerfile` (Node → `web/dist` → Python). Подробнее — [docs/STACK.md](docs/STACK.md).
