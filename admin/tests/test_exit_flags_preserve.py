"""exit_flags не затираются connection/routing save без поля."""

from app.exits import exit_secrets as es
from app.routing import routing_config as rc


EXIT = {
    "id": "alpha",
    "label": "Alpha",
    "outbound": "exit-alpha",
    "interface": "awgx-alpha",
    "protocol": "awg",
}


def test_write_routing_keeps_prior_flags_when_omitted(tmp_path):
    admin = tmp_path
    first = {
        "default_exit": "alpha",
        "custom_exits": [EXIT],
        "domain_routes": [],
        "ip_cidr_routes": [],
        "exit_flags": {"alpha": "de"},
        "exit_colors": {"alpha": "#10c14e"},
    }
    rc.write_routing(admin, first)
    # Как update connection: тело без exit_flags.
    again = {
        "default_exit": "alpha",
        "custom_exits": [dict(EXIT)],
        "domain_routes": [],
        "ip_cidr_routes": [],
        "exit_colors": {"alpha": "#10c14e"},
    }
    written = rc.write_routing(admin, again)
    assert written["exit_flags"].get("alpha") == "de"


def test_write_routing_hydrates_flag_from_secrets(tmp_path):
    admin = tmp_path
    es.merge_secrets(admin, "alpha", {"flag": "br"})
    body = {
        "default_exit": "alpha",
        "custom_exits": [EXIT],
        "domain_routes": [],
        "ip_cidr_routes": [],
    }
    written = rc.write_routing(admin, body)
    assert written["exit_flags"].get("alpha") == "br"
