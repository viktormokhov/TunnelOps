from app.infra.dockerutil import _inspect_name_and_format


def test_inspect_name_before_format():
    name, fmt = _inspect_name_and_format(
        ["amnezia-awg2", "--format", '{{range .Mounts}}{{.Source}}{{end}}']
    )
    assert name == "amnezia-awg2"
    assert fmt and "Mounts" in fmt


def test_inspect_format_before_name():
    name, fmt = _inspect_name_and_format(
        ["-f", "{{.State.Running}}", "tunnel-ops"]
    )
    assert name == "tunnel-ops"
    assert fmt == "{{.State.Running}}"
