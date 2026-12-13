"""Кодек строки импорта AmneziaVPN `vpn://…` и QR (chunked, как в amnezia-client)."""

import base64
import collections
import json
import struct
import zlib
from typing import Any

# client/core/defs.h — magic для chunked QR (exportController / importController)
QR_MAGIC_CODE = 1984
QR_CHUNK_PAYLOAD_SIZE = 850


def qt_compress(data: bytes, *, level: int = 8) -> bytes:
    """Формат QByteArray qCompress: 4 байта длины (BE) + zlib."""
    return struct.pack(">I", len(data)) + zlib.compress(data, level)


def qt_uncompress(blob: bytes) -> bytes:
    orig_len = int.from_bytes(blob[:4], byteorder="big")
    out = zlib.decompress(blob[4:])
    if len(out) != orig_len:
        raise ValueError("length mismatch after zlib decompress")
    return out


def _config_json_bytes(config: dict[str, Any]) -> bytes:
    return json.dumps(config, separators=(",", ":")).encode("utf-8")


def encode_vpn_link(config: dict[str, Any]) -> str:
    """Превращает dict конфигурации Amnezia в строку vpn:// (как «Поделиться» в клиенте)."""
    raw = qt_compress(_config_json_bytes(config), level=8)
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    return f"vpn://{b64}"


def encode_amnezia_qr_chunks(config: dict[str, Any]) -> list[str]:
    """
    Строки для QR-кодов: base64url(chunk), не vpn://.
    Совместимо с ExportController::generateQrCodeImageSeries + ImportController::parseQrCodeChunk.
    """
    compressed = qt_compress(_config_json_bytes(config), level=8)
    chunk_count = max(1, (len(compressed) + QR_CHUNK_PAYLOAD_SIZE - 1) // QR_CHUNK_PAYLOAD_SIZE)
    payloads: list[str] = []
    for chunk_id in range(chunk_count):
        start = chunk_id * QR_CHUNK_PAYLOAD_SIZE
        piece = compressed[start : start + QR_CHUNK_PAYLOAD_SIZE]
        packet = struct.pack(">hBBI", QR_MAGIC_CODE, chunk_count, chunk_id, len(piece)) + piece
        payloads.append(base64.urlsafe_b64encode(packet).decode("ascii").rstrip("="))
    return payloads


def decode_amnezia_qr_chunks(chunk_payloads: list[str]) -> dict[str, Any]:
    """Сборка dict из QR-чанков Amnezia (обратно к encode_amnezia_qr_chunks)."""
    parts: dict[int, bytes] = {}
    total = None
    for raw in chunk_payloads:
        s = raw.strip()
        pad = (4 - len(s) % 4) % 4
        s += "=" * pad
        packet = base64.urlsafe_b64decode(s)
        magic, count, chunk_id, size = struct.unpack(">hBBI", packet[:8])
        if magic != QR_MAGIC_CODE:
            raise ValueError("bad QR magic")
        if total is None:
            total = count
        elif total != count:
            raise ValueError("chunk count mismatch")
        parts[chunk_id] = packet[8 : 8 + size]
    if total is None or len(parts) != total:
        raise ValueError("incomplete QR series")
    compressed = b"".join(parts[i] for i in range(total))
    return json.loads(qt_uncompress(compressed), object_pairs_hook=collections.OrderedDict)


def decode_vpn_link(encoded: str) -> dict[str, Any]:
    """Парсит vpn://… в dict."""
    s = encoded.strip()
    if s.startswith("vpn://"):
        s = s[6:]
    pad = (4 - len(s) % 4) % 4
    s += "=" * pad
    blob = base64.urlsafe_b64decode(s)
    try:
        return json.loads(qt_uncompress(blob), object_pairs_hook=collections.OrderedDict)
    except (zlib.error, ValueError):
        return json.loads(blob.decode("utf-8"), object_pairs_hook=collections.OrderedDict)