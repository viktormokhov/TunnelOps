
from app.services import geo_line_for_ui, normalize_geo_domain


def test_normalize_geo_domain_apex_and_subdomains():
    assert normalize_geo_domain(".cursor.sh") == "||cursor.sh"
    assert normalize_geo_domain("*.cursor.sh") == "||cursor.sh"
    assert normalize_geo_domain("chatgpt.com") == "||chatgpt.com"


def test_geo_line_for_ui():
    assert geo_line_for_ui("||cursor.sh") == ".cursor.sh"
    assert geo_line_for_ui("youtube.com") == "youtube.com"