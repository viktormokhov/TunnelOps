/** Типы снимка клиентов и черновика политик. */

export type TunnelType = "amnezia" | "wireguard" | "vless" | string;
export type ClientIcon = "computer" | "server" | "router" | "phone";

export type ClientRouteRow = {
  vpn_ip?: string;
  route?: string;
  exit?: string;
  label?: string;
  domains?: string[];
  cidrs?: string[];
  preset?: string;
};

export type ClientRow = {
  client_id?: string;
  vpn_ip?: string;
  tunnel_type?: TunnelType;
  alias?: string;
  display_name?: string;
  amnezia_name?: string;
  real_ip?: string;
  client_icon?: ClientIcon;
  updated_at_unix?: number | null;
  handshake_age_sec?: number | null;
  latest_handshake_unix?: number | null;
  enabled?: boolean;
  reserved?: boolean;
  blocked_protocols?: string[];
  blocked_sites?: string[];
  client_exit?: string;
  client_exit_all_traffic?: boolean;
  client_routes?: ClientRouteRow[];
  rate_limit_download?: number | string;
  rate_limit_upload?: number | string;
  allow_share?: boolean;
  max_sessions?: number;
};

export type RateLimitDraft = {
  download_mbit: number | string;
  upload_mbit: number | string;
};

export type LanEntry = {
  gateway?: string;
  cidr?: string;
  allow?: string[];
};

export type AccessPolicy = {
  lans?: LanEntry[];
  lan_cidr?: string;
  lan_allow?: string[];
  peer_isolation?: boolean;
  admin_ips?: string[];
};

export type RouteChoice = {
  id: string;
  label: string;
  color?: string;
  flag?: string;
};

export type ClientsSnapshot = {
  clients: ClientRow[];
  aliases?: { vpn_ip: string; alias: string }[];
  client_meta?: { key: string; icon: ClientIcon }[];
  blocks?: { vpn_ip: string; protocols: string[] }[];
  site_blocks?: { vpn_ip: string; domains: string[] }[];
  client_exits?: { vpn_ip: string; exit?: string; all_traffic?: boolean }[];
  client_routes?: ClientRouteRow[];
  rate_limits?: {
    vpn_ip: string;
    download_mbit?: number | string;
    upload_mbit?: number | string;
  }[];
  disabled?: string[];
  block_catalog?: { id: string; label?: string; protocols?: string[] }[];
  ndpi_catalog?: { id: string; label?: string }[];
  access_policy?: AccessPolicy;
  lan_access?: { cidr?: string; allow?: string[]; lans?: LanEntry[] };
  features?: { lan_access?: boolean };
  route_choices?: RouteChoice[];
  default_exit?: string;
  protocols?: Record<string, { enabled?: boolean; listen_port?: number | string }>;
  suggested_endpoint?: string;
};

export type ClientsDraft = {
  blocks: Map<string, Set<string>>;
  siteBlocks: Map<string, string[]>;
  exits: Map<string, string>;
  allTraffic: Set<string>;
  rateLimits: Map<string, RateLimitDraft>;
  enabled: Map<string, boolean>;
  routes: Map<string, ClientRouteRow[]>;
  aliases: Map<string, string>;
  icons: Map<string, ClientIcon>;
};

export type PutClientsBody = {
  aliases: { vpn_ip: string; alias: string }[];
  client_meta: { key: string; icon: ClientIcon }[];
  blocks: { vpn_ip: string; protocols: string[] }[];
  site_blocks: { vpn_ip: string; domains: string[] }[];
  client_exits: { vpn_ip: string; exit: string; all_traffic?: boolean }[];
  client_routes: ClientRouteRow[];
  rate_limits: {
    vpn_ip: string;
    download_mbit?: number | string;
    upload_mbit?: number | string;
  }[];
  vless_policies: {
    client_id: string;
    alias: string;
    enabled: boolean;
    exit: string;
    all_traffic: boolean;
    routes: { route: string; domains: string[]; cidrs: string[] }[];
    site_blocks: string[];
    blocks: string[];
  }[];
};
