"""Ответы бота на /start без кода и с неверным кодом."""

from pathlib import Path
from unittest.mock import patch

from app.telegram import bot_worker as worker
from app.telegram import settings_store as store


def test_start_without_code_replies_chat_id(tmp_path: Path):
    store.write_settings(tmp_path, {"enabled": True, "bot_token": "t:ok"})
    sent: list[tuple[str, str]] = []

    def fake_send(_token: str, chat_id: str, text: str, **_kw):
        sent.append((chat_id, text))
        return {"ok": True}

    with patch.object(worker.tg, "send_message", side_effect=fake_send):
        worker._handle_message(
            tmp_path,
            "t:ok",
            {"chat": {"id": 777}, "text": "/start"},
        )
    assert len(sent) == 1
    assert sent[0][0] == "777"
    assert "777" in sent[0][1]


def test_start_bad_code_replies(tmp_path: Path):
    store.write_settings(tmp_path, {"enabled": True, "bot_token": "t:ok"})
    store.create_pairing_code(tmp_path)
    sent: list[str] = []

    def fake_send(_token: str, chat_id: str, text: str, **_kw):
        sent.append(text)
        return {"ok": True}

    with patch.object(worker.tg, "send_message", side_effect=fake_send):
        worker._handle_message(
            tmp_path,
            "t:ok",
            {"chat": {"id": 1}, "text": "/start deadbeef"},
        )
    assert sent and "Invalid" in sent[0]


def test_start_allowed_gets_help(tmp_path: Path):
    store.write_settings(
        tmp_path,
        {"enabled": True, "bot_token": "t:ok", "chat_ids": ["42"]},
    )
    sent: list[str] = []

    def fake_send(_token: str, chat_id: str, text: str, **_kw):
        sent.append(text)
        return {"ok": True}

    with patch.object(worker.tg, "send_message", side_effect=fake_send):
        worker._handle_message(
            tmp_path,
            "t:ok",
            {"chat": {"id": 42}, "text": "/start"},
        )
    assert sent and "Already paired" in sent[0]
