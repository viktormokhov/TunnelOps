# Third-Party Notices

TunnelOps source code is licensed under the [MIT License](../LICENSE).

This document lists major third-party software that TunnelOps depends on at
build or run time. Those components remain under their own licenses. This is
not legal advice; verify upstream LICENSE files for the versions you deploy.

## Runtime components

| Component | Upstream | License |
|-----------|----------|---------|
| AmneziaWG (`amneziawg-go`, amneziawg-tools) | [amnezia-vpn/amneziawg-go](https://github.com/amnezia-vpn/amneziawg-go) | MIT |
| sing-box | [SagerNet/sing-box](https://github.com/SagerNet/sing-box) | GPL-3.0-or-later (with additional naming restriction; see upstream LICENSE) |
| AdGuard Home | [AdguardTeam/AdGuardHome](https://github.com/AdguardTeam/AdGuardHome) | GPL-3.0 |
| WireGuard | [WireGuard](https://www.wireguard.com/) | GPL-2.0 (kernel); tools per upstream |
| Docker base images (Ubuntu, `python:slim`, etc.) | Docker Hub / distribution vendors | Per image / distribution |

The Docker container name `amnezia-awg2` is an implementation detail. The
protocol version in use is AmneziaWG 3.x.

## Python dependencies (admin)

Declared in [`admin/requirements.txt`](../admin/requirements.txt) and
[`admin/pyproject.toml`](../admin/pyproject.toml).

Notable direct dependencies:

| Package | License (typical) |
|---------|-------------------|
| FastAPI, Pydantic, pydantic-settings, python-dotenv, PyYAML | MIT |
| Starlette, Uvicorn, Click, itsdangerous, anyio | BSD-3-Clause |
| cryptography | Apache-2.0 OR BSD |
| bcrypt, python-multipart | Apache-2.0 |
| segno | BSD-3-Clause |
| Paramiko | LGPL-2.1 |

For an exact SPDX license of an installed wheel, run `pip show <package>` or
inspect the package metadata on [PyPI](https://pypi.org/).

## Frontend (admin UI)

Declared in [`admin/web/package.json`](../admin/web/package.json): React, Vite, TanStack Query and related tooling — typically MIT. Exact SPDX: inspect `node_modules/<pkg>/LICENSE` or the package metadata on npm.

Стек продукта: [STACK.md](STACK.md). Каталог фич: [FEATURES.md](FEATURES.md).

## Attribution

Copyright and license notices for third-party works belong to their respective
authors. Redistribution of those works must comply with their licenses.
TunnelOps does not relicense them.
