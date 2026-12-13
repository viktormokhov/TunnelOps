"""At-rest encryption for admin secrets (LLM key, exit SSH keys, …)."""

import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
from typing import Any

from app.config.settings import settings

LLM_FILE = "llm_settings.json"
_SALT = b"tunnel-ops-llm-v1"
ENC_PREFIX = "enc:v1:"


def _master_key() -> bytes:
    raw = (
        os.environ.get("SECRETS_KEY")
        or settings.session_secret
        or "changeme"
    ).encode("utf-8")
    return hashlib.pbkdf2_hmac("sha256", raw, _SALT, 120_000, dklen=32)


def _stream(key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        out.extend(hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest())
        counter += 1
    return bytes(out[:length])


def encrypt_text(plain: str) -> str:
    data = (plain or "").encode("utf-8")
    nonce = os.urandom(16)
    key = _master_key()
    stream = _stream(key, nonce, len(data))
    cipher = bytes(a ^ b for a, b in zip(data, stream))
    return base64.urlsafe_b64encode(nonce + cipher).decode("ascii")


def decrypt_text(token: str) -> str:
    raw = base64.urlsafe_b64decode((token or "").encode("ascii"))
    if len(raw) < 16:
        raise ValueError("invalid ciphertext")
    nonce, cipher = raw[:16], raw[16:]
    stream = _stream(_master_key(), nonce, len(cipher))
    return bytes(a ^ b for a, b in zip(cipher, stream)).decode("utf-8")


def wrap_secret(plain: str | None) -> str:
    """Зашифровать чувствительное поле (идемпотентно для уже enc:v1:)."""
    text = "" if plain is None else str(plain)
    if not text or text.startswith(ENC_PREFIX):
        return text
    return ENC_PREFIX + encrypt_text(text)


def unwrap_secret(token: str | None) -> str:
    """Расшифровать enc:v1:…; plaintext без префикса — legacy as-is."""
    text = "" if token is None else str(token)
    if not text:
        return ""
    if not text.startswith(ENC_PREFIX):
        return text
    return decrypt_text(text[len(ENC_PREFIX) :])


def llm_settings_path(admin_dir: Path) -> Path:
    return admin_dir / LLM_FILE


def read_llm_settings(admin_dir: Path) -> dict[str, Any]:
    path = llm_settings_path(admin_dir)
    if not path.exists():
        return {
            "api_base": (settings.llm_api_base or "").strip(),
            "model": (settings.llm_model or "").strip() or "gpt-4.1-mini",
            "api_key_configured": bool((settings.llm_api_key or "").strip()),
            "api_key": "",
        }
    data = json.loads(path.read_text(encoding="utf-8"))
    configured = bool(data.get("api_key_enc")) or bool((settings.llm_api_key or "").strip())
    return {
        "api_base": str(data.get("api_base") or settings.llm_api_base or "").strip(),
        "model": str(data.get("model") or settings.llm_model or "gpt-4.1-mini").strip(),
        "api_key_configured": configured,
        "api_key": "",
    }


def write_llm_settings(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]:
    path = llm_settings_path(admin_dir)
    current: dict[str, Any] = {}
    if path.exists():
        try:
            current = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            current = {}

    api_base = str(body.get("api_base", current.get("api_base", ""))).strip()
    model = str(body.get("model", current.get("model", ""))).strip() or "gpt-4.1-mini"
    api_key = body.get("api_key", None)

    out = {"api_base": api_base, "model": model}
    if api_key is None:
        if current.get("api_key_enc"):
            out["api_key_enc"] = current["api_key_enc"]
    else:
        api_key = str(api_key).strip()
        if api_key:
            out["api_key_enc"] = encrypt_text(api_key)
        # empty string clears key
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return read_llm_settings(admin_dir)


def resolve_llm_credentials(admin_dir: Path) -> dict[str, str]:
    """Runtime credentials for suggest: file first, env fallback."""
    path = llm_settings_path(admin_dir)
    api_base = (settings.llm_api_base or "").strip()
    model = (settings.llm_model or "").strip() or "gpt-4.1-mini"
    api_key = (settings.llm_api_key or "").strip()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            data = {}
        api_base = str(data.get("api_base") or api_base).strip()
        model = str(data.get("model") or model).strip() or model
        enc = data.get("api_key_enc")
        if enc:
            try:
                api_key = decrypt_text(str(enc))
            except Exception:
                pass
    return {"api_base": api_base, "model": model, "api_key": api_key}
