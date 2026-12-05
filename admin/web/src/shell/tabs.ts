/** Id вкладок и ключи nav.* для подписей. */

export const TAB_IDS = [
  "overview",
  "routing",
  "traffic",
  "geomap",
  "clients",
  "exits",
  "ip-cidr",
  "domains",
  "geo",
  "health",
  "firewall",
  "settings",
] as const;

export type TabId = (typeof TAB_IDS)[number];

export const TAB_TITLE_KEYS: Record<TabId, string> = {
  overview: "nav.overview",
  routing: "nav.logs",
  traffic: "nav.traffic",
  geomap: "nav.geomap",
  clients: "nav.clients",
  exits: "nav.exits",
  "ip-cidr": "nav.ip",
  domains: "nav.domains",
  geo: "nav.geo",
  health: "nav.server",
  firewall: "nav.firewall",
  settings: "nav.settings",
};

export const EXIT_GATED_TABS = new Set<TabId>(["domains", "ip-cidr", "geo"]);
export const CLIENT_GATED_TABS = new Set<TabId>(["clients"]);

export const TAB_STORAGE_KEY = "tunnel-ops-tab";
export const SIDEBAR_COLLAPSE_KEY = "tunnel-ops-sidebar-collapsed";

export function parseTabId(raw: string | null): TabId {
  if (raw && (TAB_IDS as readonly string[]).includes(raw)) return raw as TabId;
  return "overview";
}
