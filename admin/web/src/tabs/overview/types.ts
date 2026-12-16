/** Ответ GET /api/dashboard. */

export type DashboardClient = {
  name?: string;
  display_name?: string;
  amnezia_name?: string;
  vpn_ip: string;
  real_ip?: string;
  enabled?: boolean;
  client_exit?: string;
  handshake_age_sec?: number | null;
  tunnel_type?: string;
  traffic_day_total?: number;
};

export type DashboardExit = {
  id: string;
  label: string;
  interface?: string;
  protocol?: string;
  transport?: string;
  network?: string;
  listen_port?: number;
  port?: number;
  endpoint?: string;
  healthy?: boolean;
  handshake_age_sec?: number | null;
  latest_handshake?: string;
  unhealthy_routing?: boolean;
  color?: string;
  flag?: string;
};

export type SystemHealth = {
  containers?: HealthContainer[];
  containers_running?: number;
  containers_total?: number;
  disk?: HealthDisk;
  logs?: HealthLog[];
  exits?: HealthExit[];
  exits_healthy?: number;
  exits_total?: number;
  ndpi?: HealthNdpi | null;
  host?: HealthHost | null;
};

export type HealthHost = {
  os?: string | null;
  kernel?: string | null;
  uptime_sec?: number | null;
  reboot_required?: boolean;
  apt_cache_age_sec?: number | null;
  upgradable?: number;
  packages?: string[];
  update_available?: boolean | null;
  ok?: boolean;
  error?: string;
};

export type HealthAccess = {
  label?: string;
  value: string;
};

export type HealthStackUpdate = {
  id: string;
  label?: string;
  current?: string | null;
  latest?: string;
  notes?: string;
};

export type HealthContainer = {
  name: string;
  running?: boolean;
  status?: string;
  version?: string;
  latest_version?: string;
  latest_notes?: string;
  update_available?: boolean;
  stack_updates?: HealthStackUpdate[];
  uptime_sec?: number;
  ips?: string[];
  ports?: string[];
  shared_netns?: string | null;
  access?: HealthAccess[];
};

export type HealthDisk = {
  used_percent: number;
  used_bytes: number;
  total_bytes: number;
  free_bytes: number;
};

export type HealthLog = {
  name: string;
  path?: string;
  mtime?: string;
  size_bytes: number;
};

export type HealthExit = {
  id?: string;
  label?: string;
  healthy?: boolean;
  handshake_age_sec?: number | null;
  interface?: string;
  protocol?: string;
  endpoint?: string;
  transport?: string;
  outbound?: string;
};

export type HealthNdpi = {
  loaded?: boolean;
  running?: boolean;
  status?: string;
  version?: string;
  latest_version?: string;
  update_available?: boolean;
  kernel?: string;
  kernel_ok?: boolean;
  protocols?: number;
  module_path?: string;
  name?: string;
};

export type DashboardData = {
  updated_at?: string;
  default_exit?: string;
  exits?: DashboardExit[];
  clients?: DashboardClient[];
  clients_count?: number;
  exits_healthy?: number;
  exits_total?: number;
  routing_policy?: {
    geo_blocked?: number;
    ip_cidr_routes?: number;
    domain_routes?: number;
    client_routes?: number;
  };
  health?: SystemHealth | null;
};

export type RouteTestResult = {
  route?: string;
  route_label?: string;
  domain?: string;
  vpn_ip?: string;
  outbound?: string;
  reason?: string;
};

export type IfaceLiveRow = {
  id?: string;
  label?: string;
  total_bps?: number;
};