from app.routing.route_presets import expand_preset, list_presets


def test_youtube_preset_expand():
    row = expand_preset("youtube")
    assert row is not None
    assert row["id"] == "youtube"
    assert row["label"] == "YouTube"
    assert "youtube.com" in row["domains"]
    assert "googlevideo.com" in row["domains"]
    assert "ytimg.com" in row["domains"]
    assert "www.youtube.com" not in row["domains"]


def test_unknown_preset():
    assert expand_preset("nope") is None


def test_list_presets_includes_youtube():
    ids = {p["id"] for p in list_presets()}
    assert "youtube" in ids
