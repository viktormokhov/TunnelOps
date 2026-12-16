"""TunnelOps service layer — re-exports for main and tests."""
from ._common import (
    ADMIN_DIR,
    CONFIG_FILE,
    GEO_FILE,
    GEO_HEADER,
    ensure_admin_files,
    read_lines,
    write_lines,
)
from .access import (
    get_access_policy,
    get_lan_access,
    get_protocol_job,
    get_protocols,
    save_access_policy,
    save_protocols,
    set_gateway_lan,
    suggested_client_endpoint,
)
from .apply import apply_changes
from .backup_ops import export_backup, import_backup
from .clients_ops import (
    apply_disabled_runtime,
    clear_client_stats,
    create_amnezia_client,
    create_vpn_client,
    delete_amnezia_client,
    get_amnezia_client_config,
    get_client_dest_history,
    get_client_site_stats,
    get_clients_settings,
    list_route_presets,
    purge_deleted_client_data,
    reissue_amnezia_client,
    save_clients_settings,
    set_client_admin_access,
    set_client_enabled,
    set_client_lan_access,
    suggest_client_route,
)
from .dashboard import get_dashboard, get_traffic_live, get_traffic_stats, stats, test_route
from .exits_ops import (
    delete_exit_server,
    exit_host_health,
    get_exit_connection,
    get_exit_job,
    get_llm_settings,
    list_exits_overview,
    path_check_exit,
    path_check_exits,
    provision_exit,
    save_llm_settings,
    test_llm_settings,
    update_exit_connection,
)
from .geo import add_geo_domain, geo_has_domain, geo_line_for_ui, normalize_geo_domain, probe_domain_direct
from .routing_events import invalidate_routing_cache, lookup_dns, query_routing_events, routing_facets
from .routing_settings import (
    generate_tunnel_keys,
    generate_tunnel_obfuscation,
    get_routing_settings,
    save_routing_settings,
)
from .singbox_util import host_netns_container
from .telegram_ops import (
    create_telegram_pairing,
    get_telegram_settings,
    remove_telegram_chat,
    save_telegram_settings,
    test_telegram_settings,
)
