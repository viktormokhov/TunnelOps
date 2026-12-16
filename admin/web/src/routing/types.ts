/** Типы маршрутизации и exit-джобов. */

export type TunnelStatus = {
  up?: boolean;
  healthy?: boolean;
  latest_handshake?: string;
  handshake_age_sec?: number | null;
  host_reachable?: boolean | null;
  endpoint?: string;
};

export type ExitTunnel = {
  endpoint?: string;
  listen_port?: number;
  transport?: string;
  peer_public_key?: string;
  private_key?: string;
  address?: string;
  obfuscation?: Record<string, string>;
};

export type ExitRow = {
  id: string;
  label: string;
  protocol?: string;
  color?: string;
  flag?: string;
  builtin?: boolean;
  outbound?: string;
  interface?: string;
  tunnel_status?: TunnelStatus | null;
  transport?: string;
  network?: string;
  listen_port?: number;
  port?: number;
  tunnel?: ExitTunnel;
  route_internal?: boolean;
  internal_subnet?: string;
};

export type DomainRoute = {
  domain: string;
  route: string;
};

export type IpCidrRoute = {
  name: string;
  route: string;
  cidrs: string[];
};

export type RouteChoice = {
  id: string;
  label: string;
  outbound?: string;
  color?: string;
  flag?: string;
};

/** off не хранится на сервере; record = лёгкий, fragment = тяжёлый. */
export type DpiBypassMode = "off" | "record" | "fragment";

export type DpiBypass = {
  mode?: DpiBypassMode;
  domains?: string[];
};

export type RoutingSnapshot = {
  default_exit?: string;
  domain_routes?: DomainRoute[];
  ip_cidr_routes?: IpCidrRoute[];
  exit_colors?: Record<string, string>;
  exit_flags?: Record<string, string>;
  enter_country_code?: string;
  custom_exits?: ExitRow[];
  fail_closed?: boolean;
  dpi_bypass?: DpiBypass;
  exits?: ExitRow[];
  route_choices?: RouteChoice[];
};

export type ExitJobStep = {
  id?: string;
  label?: string;
  status?: string;
  detail?: string;
};

export type ExitJobAdviceItem = {
  priority?: string;
  category?: string;
  title?: string;
  detail?: string;
};

export type ExitJobRecommendations = {
  summary?: string;
  source?: string;
  warning?: string;
  items?: ExitJobAdviceItem[];
  facts_digest?: { key?: string; value?: string }[];
};

export type ExitJob = {
  status: string;
  type?: string;
  exit_id?: string;
  steps?: ExitJobStep[];
  log_tail?: string[];
  error?: string;
  recommendations?: ExitJobRecommendations | null;
};