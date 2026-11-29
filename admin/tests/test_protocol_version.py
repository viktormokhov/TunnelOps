from app.clients.amnezia_clients import _detect_protocol_version

AWG2_LIKE_PARAMS = {
    "Jc": "4",
    "Jmin": "10",
    "Jmax": "50",
    "S1": "46",
    "S2": "139",
    "S3": "19",
    "S4": "6",
    "H1": "1000000000-1000000100",
    "H2": "2000000000-2000000100",
}


def test_detect_awg2_like_params():
    assert _detect_protocol_version(AWG2_LIKE_PARAMS) == "2"


def test_detect_legacy_without_s3_s4():
    assert _detect_protocol_version({"Jmin": "64", "Jmax": "512", "H1": "1-100"}) == "1.5"


def test_detect_legacy_fixed_h_headers():
    assert _detect_protocol_version({"S3": "1", "S4": "2", "H1": "12345"}) == "1.5"