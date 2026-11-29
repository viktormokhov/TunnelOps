import json
from pathlib import Path

import pytest


@pytest.fixture
def admin_dir(tmp_path: Path) -> Path:
    path = tmp_path / "admin"
    path.mkdir()
    return path


@pytest.fixture
def minimal_config(tmp_path: Path) -> Path:
    cfg = {
        "route": {
            "rules": [
                {"action": "sniff", "sniffer": ["tls"]},
                {
                    "source_ip_cidr": ["10.8.1.2/32"],
                    "domain": ["blocked.example"],
                    "action": "route",
                    "outbound": "exit-beta",
                },
                {
                    "domain": ["blocked.example"],
                    "domain_suffix": [".blocked.example"],
                    "action": "route",
                    "outbound": "exit-alpha",
                },
                {
                    "domain_suffix": [".ru"],
                    "action": "route",
                    "outbound": "direct",
                },
            ],
            "final": "direct",
        }
    }
    path = tmp_path / "config.json"
    path.write_text(json.dumps(cfg), encoding="utf-8")
    return path


@pytest.fixture
def routing_two_exits(admin_dir: Path) -> None:
    routing = {
        "default_exit": "alpha",
        "domain_routes": [{"domain": "custom.example", "route": "beta"}],
        "custom_exits": [
            {
                "id": "alpha",
                "label": "Alpha",
                "outbound": "exit-alpha",
                "interface": "awg-exit-alpha",
            },
            {
                "id": "beta",
                "label": "Beta",
                "outbound": "exit-beta",
                "interface": "awg-exit-beta",
            },
        ],
    }
    (admin_dir / "routing.json").write_text(json.dumps(routing), encoding="utf-8")
