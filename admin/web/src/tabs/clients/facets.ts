/** Фильтры колонок таблицы клиентов и общие хелперы вкладки. */

import { exitColor, exitFlag, routeLabel } from "../../routing/badges";
import type { RoutingSnapshot } from "../../routing/types";
import type { ProtocolsMap } from "../../shell/ShellContext";
import type { ColFacet } from "../../ui/ColFilterTh";
import type { ClientRow, ClientsDraft, ClientsSnapshot } from "./types";

export type ColKey = "amnezia" | "vpn_ip" | "real_ip";
export type Filters = Record<ColKey, Set<string>>;

export type ProtoCfg = {
  enabled?: boolean;
  listen_port?: number | string;
  endpoint_host?: string;
};

export function emptyFilters(): Filters {
  return { amnezia: new Set(), vpn_ip: new Set(), real_ip: new Set() };
}

function cellValue(row: ClientRow, key: ColKey): string {
  if (key === "amnezia") return row.amnezia_name || row.display_name || "";
  return row[key] || "";
}

export function clientMatchesFilters(row: ClientRow, filters: Filters): boolean {
  return (Object.keys(filters) as ColKey[]).every(
    (key) => !filters[key].size || filters[key].has(cellValue(row, key)),
  );
}

export function buildFacets(rows: ClientRow[], key: ColKey): ColFacet[] {
  const counter = new Map<string, number>();
  for (const row of rows) {
    const value = cellValue(row, key);
    if (value) counter.set(value, (counter.get(value) || 0) + 1);
  }
  return [...counter.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export function protoCfg(
  shell: ProtocolsMap,
  snap: ClientsSnapshot | null,
  key: string,
): ProtoCfg {
  return shell[key] ?? snap?.protocols?.[key] ?? {};
}

export function exitInfo(
  snap: ClientsSnapshot,
  routing: RoutingSnapshot | null,
  id: string,
): { label: string; color: string; flag: string } {
  const raw = String(id || "").trim().toLowerCase();
  const hit = snap.route_choices?.find((c) => c.id === id);
  const fromRouting = routing
    ? (routing.exits || []).find((e) => e.id === id)
    : undefined;
  let flag =
    hit?.flag ||
    fromRouting?.flag ||
    (routing?.exit_flags || {})[id] ||
    "";
  if ((!flag || raw === "direct") && routing) {
    flag = exitFlag(routing, raw || id) || flag;
  }
  return {
    label: hit?.label || (routing ? routeLabel(routing, id) : id),
    color: hit?.color || (routing ? exitColor(routing, id) : ""),
    flag,
  };
}

export function rateSummary(
  draft: ClientsDraft,
  key: string,
): { text: string; limited: boolean } {
  const lim = draft.rateLimits.get(key);
  const parts: string[] = [];
  if (lim?.download_mbit) parts.push(`↓${lim.download_mbit}`);
  if (lim?.upload_mbit) parts.push(`↑${lim.upload_mbit}`);
  return parts.length
    ? { text: parts.join(" "), limited: true }
    : { text: "∞", limited: false };
}
