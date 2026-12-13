import pytest

from app.protocols import protocol_jobs as pj


def test_get_job_rejects_path_traversal(tmp_path):
    with pytest.raises(FileNotFoundError):
        pj.get_job(tmp_path, "../secrets")
    with pytest.raises(FileNotFoundError):
        pj.get_job(tmp_path, "not-a-uuid")


def test_get_job_reads_uuid(tmp_path):
    job = pj.create_job(tmp_path, protocol="vless_reality", action="enable")
    loaded = pj.get_job(tmp_path, job["id"])
    assert loaded["id"] == job["id"]
    assert loaded["status"] == "running"
