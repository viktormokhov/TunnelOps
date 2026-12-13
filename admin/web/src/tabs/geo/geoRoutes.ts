/** Merge/split строк Гео: default exit → geo list, иной exit → domain_routes. */

/** Маркер legacy/import; в UI храним реальный id default exit. */
export const GEO_ROUTE_GLOBAL = "global";

export type GeoRouteRow = {
  domain: string;
  route: string;
};

export function normalizeGeoRouteDomain(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^\./, "");
}

/** Пусто / global / direct → defaultExit; иначе id ноды. */
export function normalizeGeoRouteId(
  raw: string,
  defaultExit = "",
): string {
  const route = String(raw || "")
    .trim()
    .toLowerCase();
  const def = String(defaultExit || "")
    .trim()
    .toLowerCase();
  if (!route || route === GEO_ROUTE_GLOBAL || route === "direct") {
    return def || GEO_ROUTE_GLOBAL;
  }
  return route;
}

export function isDefaultGeoRoute(route: string, defaultExit = ""): boolean {
  const id = normalizeGeoRouteId(route, defaultExit);
  const def = String(defaultExit || "")
    .trim()
    .toLowerCase();
  return !id || id === GEO_ROUTE_GLOBAL || (Boolean(def) && id === def);
}

export function mergeGeoRouteRows(
  geoDomains: string[],
  domainRoutes: { domain?: string; route?: string }[],
  defaultExit = "",
): GeoRouteRow[] {
  const def = String(defaultExit || "")
    .trim()
    .toLowerCase();
  const map = new Map<string, string>();
  for (const raw of geoDomains) {
    const domain = normalizeGeoRouteDomain(raw);
    if (!domain) continue;
    map.set(domain, def || GEO_ROUTE_GLOBAL);
  }
  for (const item of domainRoutes || []) {
    const domain = normalizeGeoRouteDomain(String(item?.domain || ""));
    if (!domain) continue;
    const route = String(item?.route || "")
      .trim()
      .toLowerCase();
    if (!route || route === "direct") continue;
    map.set(domain, normalizeGeoRouteId(route, defaultExit));
  }
  return [...map.entries()]
    .map(([domain, route]) => ({ domain, route }))
    .sort((a, b) => a.domain.localeCompare(b.domain));
}

export function splitGeoRouteRows(
  rows: GeoRouteRow[],
  defaultExit = "",
  exitIds: Iterable<string> = [],
): { geoDomains: string[]; domainRoutes: { domain: string; route: string }[] } {
  const known = new Set(
    [...exitIds].map((id) => String(id || "").trim().toLowerCase()).filter(Boolean),
  );
  const geoSet = new Set<string>();
  const routeMap = new Map<string, string>();

  for (const row of rows || []) {
    const domain = normalizeGeoRouteDomain(row.domain);
    if (!domain) continue;
    const route = normalizeGeoRouteId(row.route, defaultExit);
    if (isDefaultGeoRoute(route, defaultExit) || (known.size > 0 && !known.has(route))) {
      geoSet.add(domain);
      continue;
    }
    routeMap.set(domain, route);
  }

  for (const domain of routeMap.keys()) geoSet.delete(domain);

  return {
    geoDomains: [...geoSet].sort(),
    domainRoutes: [...routeMap.entries()]
      .map(([domain, route]) => ({ domain, route }))
      .sort((a, b) => a.domain.localeCompare(b.domain)),
  };
}

export function upsertGeoRouteRow(
  rows: GeoRouteRow[],
  domain: string,
  route: string,
  defaultExit = "",
): GeoRouteRow[] {
  const host = normalizeGeoRouteDomain(domain);
  if (!host) return rows;
  const nextRoute = normalizeGeoRouteId(route, defaultExit);
  const map = new Map(rows.map((r) => [r.domain, r.route]));
  map.set(host, nextRoute);
  return [...map.entries()]
    .map(([d, r]) => ({ domain: d, route: r }))
    .sort((a, b) => a.domain.localeCompare(b.domain));
}

export function removeGeoRouteRow(rows: GeoRouteRow[], domain: string): GeoRouteRow[] {
  const host = normalizeGeoRouteDomain(domain);
  return rows.filter((r) => r.domain !== host);
}

export function mergeIncomingGeoRoutes(
  current: GeoRouteRow[],
  incoming: GeoRouteRow[],
  replace: boolean,
  defaultExit = "",
): GeoRouteRow[] {
  if (replace) {
    return mergeGeoRouteRows(
      [],
      incoming.map((r) => ({
        domain: r.domain,
        route: normalizeGeoRouteId(r.route, defaultExit),
      })),
      defaultExit,
    );
  }
  const map = new Map(
    current.map((r) => [r.domain, normalizeGeoRouteId(r.route, defaultExit)]),
  );
  for (const row of incoming) {
    const domain = normalizeGeoRouteDomain(row.domain);
    if (!domain) continue;
    map.set(domain, normalizeGeoRouteId(row.route, defaultExit));
  }
  return [...map.entries()]
    .map(([domain, route]) => ({ domain, route }))
    .sort((a, b) => a.domain.localeCompare(b.domain));
}
