"""wrap/unwrap + exit secrets at-rest encryption."""

from pathlib import Path

from app.exits import exit_secrets as es
from app.routing import secret_store as ss


def test_wrap_unwrap_roundtrip(monkeypatch):
    monkeypatch.setenv("SECRETS_KEY", "test-secret-key-for-unit")
    token = ss.wrap_secret("hello-ssh-key")
    assert token.startswith(ss.ENC_PREFIX)
    assert ss.unwrap_secret(token) == "hello-ssh-key"
    assert ss.wrap_secret(token) == token  # idempotent


def test_unwrap_legacy_plaintext(monkeypatch):
    monkeypatch.setenv("SECRETS_KEY", "test-secret-key-for-unit")
    assert ss.unwrap_secret("plain-legacy") == "plain-legacy"


def test_exit_secrets_encrypted_on_disk(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("SECRETS_KEY", "test-secret-key-for-unit")
    admin = tmp_path / "admin"
    admin.mkdir()
    es.save_secrets(
        admin,
        "west",
        {
            "ssh_host": "1.2.3.4",
            "ssh_private_key": "PRIVATE-KEY-MATERIAL",
            "ddns_token": "duck-token",
            "label": "West",
        },
    )
    raw = (admin / "secrets" / "exits" / "west.json").read_text(encoding="utf-8")
    assert "PRIVATE-KEY-MATERIAL" not in raw
    assert "duck-token" not in raw
    assert ss.ENC_PREFIX in raw
    assert '"ssh_host": "1.2.3.4"' in raw

    loaded = es.load_secrets(admin, "west")
    assert loaded is not None
    assert loaded["ssh_private_key"] == "PRIVATE-KEY-MATERIAL"
    assert loaded["ddns_token"] == "duck-token"
    assert loaded["ssh_host"] == "1.2.3.4"


def test_exit_secrets_legacy_plaintext_still_loads(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("SECRETS_KEY", "test-secret-key-for-unit")
    admin = tmp_path / "admin"
    (admin / "secrets" / "exits").mkdir(parents=True)
    path = admin / "secrets" / "exits" / "old.json"
    path.write_text(
        '{"ssh_host":"9.9.9.9","ssh_private_key":"LEGACY-KEY"}\n',
        encoding="utf-8",
    )
    loaded = es.load_secrets(admin, "old")
    assert loaded["ssh_private_key"] == "LEGACY-KEY"
    # re-save encrypts
    es.save_secrets(admin, "old", loaded)
    disk = path.read_text(encoding="utf-8")
    assert "LEGACY-KEY" not in disk
    assert ss.ENC_PREFIX in disk


def test_parse_exit_host_probe():
    from app.exits.exit_host_health import _parse_probe

    raw = "\n".join([
        "OS=Ubuntu 24.04.1 LTS",
        "KERNEL=6.8.0-40-generic",
        "APT=3",
        "DOCKER=amnezia-awg2|amnezia-awg2:latest|Up 2 days",
        "DOCKER=caddy|caddy:2|Up 2 days",
    ])
    parsed = _parse_probe(raw)
    assert parsed["os"] == "Ubuntu 24.04.1 LTS"
    assert parsed["kernel"] == "6.8.0-40-generic"
    assert parsed["apt_upgradable"] == 3
    assert parsed["vpn_containers"][0]["name"] == "amnezia-awg2"
