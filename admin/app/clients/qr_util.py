"""QR-коды для импорта в Amnezia (chunked base64url, не vpn://)."""

import base64
from io import BytesIO

import segno


def amnezia_qr_png_b64(payload: str, *, scale: int = 6) -> str:
    """PNG QR; payload — base64url-строка чанка (как в amnezia-client, ECC LOW)."""
    text = (payload or "").strip()
    if not text:
        raise ValueError("payload is required")
    buf = BytesIO()
    segno.make(text, error="l", micro=False).save(
        buf,
        kind="png",
        scale=scale,
        border=4,
        dark="#000000",
        light="#ffffff",
    )
    return base64.b64encode(buf.getvalue()).decode("ascii")