
from pathlib import Path

import pytest

from app.routing.route_resolver import adguard_match, normalize_host, resolve_domain_route


def test_normalize_host_strips_scheme_and_path():
    assert normalize_host("https://Example.COM/path") == "example.com"
    assert normalize_host("  test.example:443  ") == "test.example"


@pytest.mark.parametrize(
    "host,pattern,expected",
    [
        ("example.com", "||example.com", True),
        ("www.example.com", "||example.com", True),
        ("example.com", "||example.com^", True),
        ("www.example.com", "||example.com^", False),
        ("foo.example.com", ".example.com", True),
        ("notblocked.local", "||blocked.example", False),
    ],
)
def test_adguard_match(host: str, pattern: str, expected: bool):
    assert adguard_match(host, pattern) is expected


def test_resolve_domain_route_global(
    admin_dir: Path,
    minimal_config: Path,
    routing_two_exits: None,
):
    result = resolve_domain_route(
        domain="blocked.example",
        vpn_ip=None,
        config_path=minimal_config,
        admin_dir=admin_dir,
        geo_file=admin_dir / "geo.txt",
    )
    assert result["action"] == "route"
    assert result["route"] == "alpha"
    assert result["outbound"] == "exit-alpha"


def test_resolve_domain_route_ru_direct(
    admin_dir: Path,
    minimal_config: Path,
    routing_two_exits: None,
):
    result = resolve_domain_route(
        domain="site.ru",
        vpn_ip=None,
        config_path=minimal_config,
        admin_dir=admin_dir,
        geo_file=admin_dir / "geo.txt",
    )
    assert result["route"] == "direct"
    assert result["outbound"] == "direct"


def test_resolve_domain_route_per_client_override(
    admin_dir: Path,
    minimal_config: Path,
    routing_two_exits: None,
):
    result = resolve_domain_route(
        domain="blocked.example",
        vpn_ip="10.8.1.2",
        config_path=minimal_config,
        admin_dir=admin_dir,
        geo_file=admin_dir / "geo.txt",
    )
    assert result["route"] == "beta"
    assert result["outbound"] == "exit-beta"


def test_resolve_domain_route_requires_domain():
    with pytest.raises(ValueError):
        resolve_domain_route(
            domain="",
            vpn_ip=None,
            config_path=Path("config.json"),
            admin_dir=Path("admin"),
            geo_file=Path("geo.txt"),
        )
