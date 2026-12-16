"""Выбор geo при споре провайдеров по city."""

from app.traffic import dest_geo as dg


def _row(source: str, city: str, lat: float = 55.0, lon: float = 37.0) -> dict:
    return {
        "source": source,
        "city": city,
        "country": city,
        "lat": lat,
        "lon": lon,
        "isp": "x",
        "country_code": "RU",
    }


def test_pick_geo_disagreement_prefers_ip_api_over_ipinfo():
    picked = dg._pick_geo(
        [
            _row("ipinfo", "Moscow", 55.75, 37.62),
            _row("ip-api", "Kotelnich", 58.30, 48.33),
        ]
    )
    assert picked is not None
    assert picked["city"] == "Kotelnich"
    assert picked["source"] == "ip-api"


def test_pick_geo_agreement_keeps_ipinfo_first():
    picked = dg._pick_geo(
        [
            _row("ipinfo", "Berlin", 52.52, 13.40),
            _row("ip-api", "Berlin", 52.52, 13.41),
        ]
    )
    assert picked is not None
    assert picked["source"] == "ipinfo"
