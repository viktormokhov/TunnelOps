"""Настройки Telegram: pairing, маскирование токена, allowlist."""

from pathlib import Path

from app.telegram import settings_store as store


def test_write_settings_masks_token(tmp_path: Path):
    pub = store.write_settings(
        tmp_path,
        {
            "enabled": True,
            "bot_token": "123456:ABC-SECRET",
            "notify": {"exit_tunnel": True, "client_online": True},
        },
    )
    assert pub["enabled"] is True
    assert pub["bot_token_configured"] is True
    assert pub["bot_token"] == ""
    assert pub["notify"]["exit_tunnel"] is True
    assert pub["notify"]["client_online"] is True
    raw = (tmp_path / store.FILE_NAME).read_text(encoding="utf-8")
    assert "ABC-SECRET" not in raw
    assert store.resolve_bot_token(tmp_path) == "123456:ABC-SECRET"


def test_pairing_adds_chat_once(tmp_path: Path):
    store.write_settings(tmp_path, {"enabled": True, "bot_token": "t:ok"})
    pair = store.create_pairing_code(tmp_path)
    code = pair["code"]
    assert store.try_consume_pairing(tmp_path, code, "1001") is True
    assert store.is_allowed_chat(tmp_path, "1001")
    # single-use
    assert store.try_consume_pairing(tmp_path, code, "1002") is False
    assert not store.is_allowed_chat(tmp_path, "1002")


def test_pairing_rejects_bad_code(tmp_path: Path):
    store.write_settings(tmp_path, {"enabled": True, "bot_token": "t:ok"})
    store.create_pairing_code(tmp_path)
    assert store.try_consume_pairing(tmp_path, "deadbeef", "9") is False


def test_empty_token_keeps_existing(tmp_path: Path):
    store.write_settings(tmp_path, {"bot_token": "keep:me"})
    store.write_settings(tmp_path, {"enabled": False, "bot_token": ""})
    assert store.resolve_bot_token(tmp_path) == "keep:me"


def test_add_chat_manual(tmp_path: Path):
    store.write_settings(tmp_path, {"enabled": True, "bot_token": "t:ok"})
    pub = store.add_chat(tmp_path, "4242")
    assert pub["chat_ids"] == ["4242"]
    assert store.is_allowed_chat(tmp_path, "4242")
    store.add_chat(tmp_path, "4242")
    assert store.public_settings(tmp_path)["chat_ids"] == ["4242"]
    store.add_chat(tmp_path, "not-a-number")
    assert store.public_settings(tmp_path)["chat_ids"] == ["4242"]
