"""Shared filesystem paths and list constants."""
from pathlib import Path

from app.config.settings import settings

SING_BOX_DIR = Path(settings.sing_box_dir)
ADMIN_DIR = SING_BOX_DIR / "admin"
CONFIG_FILE = SING_BOX_DIR / "config.json"

ROUTING_FILE = "routing.json"
CLIENTS_FILE = "clients.json"
CLIENT_KEYS_FILE = "client_keys.json"
CREDENTIALS_FILE = "credentials.json"
GEO_FILE_NAME = "geo-blocked-domains.txt"
TRAFFIC_BLOCKS_FILE = "traffic-blocks.iptables"
TRAFFIC_RATES_FILE = "traffic-rates.sh"
ACCESS_POLICY_FILE = "access_policy.json"
ACCESS_POLICY_SCRIPT = "access-policy.sh"
PROTOCOLS_FILE = "protocols.json"
VLESS_REALITY_KEYS_FILE = "vless_reality_keys.json"
VLESS_CLIENTS_FILE = "vless_clients.json"
TRAFFIC_STATS_FILE = "traffic-stats.json"
SITE_TRAFFIC_FILE = "site-traffic-stats.json"
DEST_GEO_CACHE_FILE = "dest-geo-cache.json"
SOURCE_HISTORY_FILE = "client-source-history.json"
WG_CLIENTS_FILE = "wg_clients.json"
LLM_SETTINGS_FILE = "llm_settings.json"
EXIT_JOBS_DIR = "exit-jobs"
EXIT_SECRETS_DIR = "secrets/exits"
ROUTING_LOG_DIR = "routing-log"

GEO_FILE = ADMIN_DIR / GEO_FILE_NAME

GEO_HEADER = "# Гео-блокировки: гнать через exit"

LIST_HEADERS = {
    "geo": "# Гео-блокировки: недоступно из РФ без VPN",
}

ADMIN_BACKUP_FILES = (
    ROUTING_FILE,
    CLIENTS_FILE,
    CLIENT_KEYS_FILE,
    GEO_FILE_NAME,
    TRAFFIC_BLOCKS_FILE,
    CREDENTIALS_FILE,
    ACCESS_POLICY_FILE,
    PROTOCOLS_FILE,
    VLESS_REALITY_KEYS_FILE,
    VLESS_CLIENTS_FILE,
)

AMNEZIA_DIR = "/opt/amnezia/awg"
AMNEZIA_STATIC_FILES = (
    "awg0.conf",
    "clientsTable",
    "wireguard_server_public_key.key",
    "wireguard_psk.key",
)
