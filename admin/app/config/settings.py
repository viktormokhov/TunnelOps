from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    sing_box_dir: str = "/opt/sing-box"
    admin_password: str = "changeme"
    session_secret: str = "change-me-session-secret"
    docker_container: str = "sing-box-router"
    vpn_core_container: str = "vpn-core"
    amnezia_container: str = "amnezia-awg2"
    # Unix sock from to-host-agent.py; empty/off → local docker CLI (dev).
    host_agent_sock: str = "/var/run/tunnel-ops-agent.sock"
    amnezia_clients_table: str = "/opt/amnezia/awg/clientsTable"
    adguard_ui_url: str = "http://10.8.1.252:3000/"
    # Home-LAN ACL UI + apply (personal enter-node). Off by default for generic deploys.
    enable_lan_access: bool = False
    # Network defaults (override per-install via env; access_policy.json can override further).
    vpn_subnet: str = "10.8.1.0/24"
    vpn_internal_subnet: str = "172.30.0.0/24"
    admin_vip: str = "10.8.1.254"
    adguard_vip: str = "10.8.1.252"
    wg_plain_vip: str = "10.8.1.253"
    adguard_real: str = "172.30.0.53"
    default_lan_cidr: str = "192.168.8.0/24"
    tunnel_probe_target: str = "1.1.1.1"
    log_tail_lines: int = 8000
    routing_live_since_minutes: int = 20
    routing_timezone: str = "UTC"
    clash_api_url: str = "http://127.0.0.1:9090"
    clash_api_secret: str = ""
    # Optional exit-harden allowlist. Else protocols.json endpoint_host or auto-detect.
    enter_public_ip: str = ""
    exit_awg_image: str = "amneziavpn/amneziawg-go:latest"
    exit_singbox_image: str = "ghcr.io/sagernet/sing-box:v1.14.6"
    llm_api_base: str = ""
    llm_api_key: str = ""
    llm_model: str = "gpt-4.1-mini"
    # react = static/ui (default). legacy — устаревший алиас, тоже React.
    admin_ui: str = "react"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
