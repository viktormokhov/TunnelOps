"""host-agent client falls back to local docker when sock missing."""

from app.infra import dockerutil


def test_agent_sock_none_when_missing(monkeypatch, tmp_path):
    missing = tmp_path / "no.sock"
    monkeypatch.setattr(dockerutil.settings, "host_agent_sock", str(missing))
    assert dockerutil.agent_sock() is None


def test_docker_run_denied_without_agent_uses_cli(monkeypatch, tmp_path):
    missing = tmp_path / "no.sock"
    monkeypatch.setattr(dockerutil.settings, "host_agent_sock", str(missing))

    calls: list[list[str]] = []

    def fake_run(cmd, **kwargs):
        calls.append(list(cmd))
        import subprocess

        return subprocess.CompletedProcess(cmd, 0, stdout="true\n", stderr="")

    monkeypatch.setattr(dockerutil.subprocess, "run", fake_run)
    r = dockerutil.run(["docker", "inspect", "-f", "{{.State.Running}}", "vpn-core"], timeout=5)
    assert r.returncode == 0
    assert calls and calls[0][0] == "docker"
