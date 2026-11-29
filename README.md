# TunnelOps

Self-hosted **enter-node**: AmneziaWG / WireGuard clients, sing-box policy routing, AdGuard DNS, and a web admin for peers and foreign exit nodes.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p align="center">
  <img src="docs/screenshots/login.png" alt="TunnelOps login" width="720">
</p>
<p align="center">
  <img src="docs/screenshots/overview.png" alt="TunnelOps overview" width="900">
</p>

```
Clients (AmneziaWG / WG — after plugin enable)
        │
        ▼
   vpn-core netns
        ├── amnezia-awg2 (optional)
        ├── sing-box-router ──► direct / exit tunnels
        ├── AdGuard (DNS / UI on VPN VIP)
        └── tunnel-ops (admin UI + API)
```

## Features

- **Клиенты VPN** — AmneziaWG and plain WireGuard as enable/disable plugins in Settings
- **Policy routing** — domain / IP CIDR / geo / per-client routes via sing-box
- **Exit nodes** — provision remote AWG/WG exits from the admin UI
- **AdGuard DNS** for VPN clients
- **Backup / restore** of admin state from Settings

## Containers

Most VPN services share one network namespace: **`vpn-core`**. AdGuard sits on `vpn-internal` and is reached via VIP/DNAT.

| Container | Required | Role |
|-----------|----------|------|
| **`vpn-core`** | yes | Owns netns; publishes `ADMIN_PORT` and plugin UDP ports |
| **`tunnel-ops`** | yes | Admin UI + API (`network_mode: service:vpn-core`) |
| **`sing-box-router`** | yes | Routing policy, geo/blocks, exit tunnels |
| **`adguardhome`** | yes | Client DNS on `vpn-internal` |
| **`amnezia-awg2`** | no | AmneziaWG inbound — started from Settings → Клиенты VPN |

Disabling Amnezia stops the plugin container, not `vpn-core` / admin / sing-box. WAN admin (`http://SERVER_IP:ADMIN_PORT`) stays up.

Full install order: **[SETUP.md](SETUP.md)**.

## Requirements

- Ubuntu 24.04+ (`amd64`), Docker Engine + Compose plugin
- `/dev/net/tun` on the host
- Public IPv4
- Temporary WAN TCP **`ADMIN_PORT`** (default `8088`) for first login
- After enabling a protocol: open that UDP listen port in the firewall

## Quick start

```bash
git clone https://github.com/viktormokhov/TunnelOps.git tunnelops && cd tunnelops
bash init.sh
# set ADMIN_PASSWORD + SESSION_SECRET in .env and admin/.env

bash host-scripts/scripts/download-sing-box.sh
docker compose up -d --build
sudo bash host-scripts/scripts/compose-bootstrap.sh
```

Open `http://SERVER_IP:8088` → **Settings → Клиенты VPN** (endpoint + UDP).  
Later from the tunnel: `http://$ADMIN_VIP:8088`.

## Configuration

See `.env.example`:

- `ADMIN_PASSWORD` / `SESSION_SECRET` — admin login  
- `VPN_SUBNET`, `ADMIN_VIP`, `ADGUARD_VIP`, `ADGUARD_REAL` — network layout  
- Optional `ENTER_PUBLIC_IP` — exit harden allowlist  
- `CLASH_API_*` — live connections / journal (ASCII values only; no Cyrillic on the same line)

Client endpoint / listen port / DNS → UI → **Клиенты VPN** (`protocols.json`).  
Runtime state lives under `sing-box/admin/` (gitignored). Keys and peers under `amnezia/awg/` (gitignored).

## Layout

```
.
├── docker-compose.yml
├── .env.example
├── LICENSE
├── SETUP.md
├── docs/screenshots/
├── admin/              # tunnel-ops (API + UI)
├── amnezia/            # Amnezia image + start.sh
├── vpn-core/           # always-on netns
├── sing-box/           # binary + admin state (examples only in git)
├── adguard/
└── host-scripts/       # bootstrap, protocol apply, …
```

## Security

- Do **not** commit `.env`, `awg*.conf`, exit SSH keys, AdGuard work DB, or `sing-box/admin/*` (except `*.example`).
- Prefer SSH keys when provisioning exits.
- Restrict `:8088` after bootstrap (VPN-only / firewall).

## Dev (admin)

```bash
cd admin
poetry install
poetry export -f requirements.txt --only main --without-hashes -o requirements.txt
poetry run uvicorn app.main:app --reload --port 8088
```

## License

[MIT](LICENSE)
