
import io
from typing import Any, Callable

import paramiko

LogFn = Callable[[str], None]


def _load_private_key(pem: str) -> paramiko.PKey:
    stream = io.StringIO(pem)
    last_exc: Exception | None = None
    for key_cls in (
        paramiko.RSAKey,
        paramiko.Ed25519Key,
        paramiko.ECDSAKey,
    ):
        stream.seek(0)
        try:
            return key_cls.from_private_key(stream)
        except Exception as exc:
            last_exc = exc
    msg = "could not parse SSH private key"
    raise ValueError(msg) from last_exc


def connect(
    *,
    host: str,
    port: int,
    username: str,
    auth_mode: str,
    private_key: str | None,
    password: str | None,
    timeout: float = 30.0,
) -> paramiko.SSHClient:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    kwargs: dict[str, Any] = {
        "hostname": host,
        "port": int(port),
        "username": username,
        "timeout": timeout,
        "allow_agent": False,
        "look_for_keys": False,
    }
    if auth_mode == "key":
        kwargs["pkey"] = _load_private_key(private_key or "")
    else:
        kwargs["password"] = password or ""
    client.connect(**kwargs)
    return client


def exec_checked(
    client: paramiko.SSHClient,
    command: str,
    *,
    log: LogFn | None = None,
    timeout: int = 600,
) -> str:
    if log:
        log(f"$ {command[:200]}")
    stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    if log and out.strip():
        for line in out.strip().splitlines()[-20:]:
            log(line)
    if code != 0:
        raise RuntimeError(f"remote exit {code}: {(err or out)[-400:]}")
    return out


def put_text(client: paramiko.SSHClient, remote_path: str, content: str) -> None:
    sftp = client.open_sftp()
    try:
        with sftp.file(remote_path, "w") as f:
            f.write(content)
    finally:
        sftp.close()