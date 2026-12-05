from app.traffic import geomap as gm


def test_host_to_public_ip_from_endpoint():
    assert gm.host_to_public_ip("113.30.149.77:443") == "113.30.149.77"
    assert gm.host_to_public_ip("10.8.1.1:51820") is None


def test_great_circle_endpoint_host_brackets():
    assert gm._endpoint_host("[2001:db8::1]:443") == "2001:db8::1"
