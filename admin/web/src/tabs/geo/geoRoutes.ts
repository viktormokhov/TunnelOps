/** Merge/split строк Гео: default exit → geo list, иной exit → domain_routes. */

/** Маркер legacy/import; в UI храним реальный id default exit. */
export const GEO_ROUTE_GLOBAL = "global";

export type GeoRouteRow = {
  domain: string;
  route: string;
};

/** Ключ сравнения без ведущей точки (cursor.sh ≡ .cursor.sh). */
export function geoDomainKey(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^\*?\./, "")
    .replace(/^\|+/, "")
    .replace(/\^$/, "");
}

/**
 * Нормализация для UI: `||zone` / `.zone` / `*.zone` → `.zone` (зона + поддомены).
 * `||zone^` → `zone` (только apex). Bare host → `.host` (как AdGuard `||` на бэке).
 */
export function normalizeGeoRouteDomain(raw: string): string {
  let s = String(raw || "")
    .trim()
    .toLowerCase();
  if (!s) return "";
  if (s.startsWith("||")) {
    const body = s.slice(2).trim();
    if (!body) return "";
    if (body.endsWith("^")) return body.slice(0, -1).replace(/^\./, "");
    return `.${body.replace(/^\./, "")}`;
  }
  if (s.startsWith("*.")) {
    const body = s.slice(2).replace(/^\./, "");
    return body ? `.${body}` : "";
  }
  if (s.startsWith(".")) {
    const body = s.replace(/^\.+/, "");
    return body ? `.${body}` : "";
  }
  return `.${s}`;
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
  const map = new Map<string, { domain: string; route: string }>();
  for (const raw of geoDomains) {
    const domain = normalizeGeoRouteDomain(raw);
    const key = geoDomainKey(domain);
    if (!key) continue;
    map.set(key, { domain, route: def || GEO_ROUTE_GLOBAL });
  }
  for (const item of domainRoutes || []) {
    const domain = normalizeGeoRouteDomain(String(item?.domain || ""));
    const key = geoDomainKey(domain);
    if (!key) continue;
    const route = String(item?.route || "")
      .trim()
      .toLowerCase();
    if (!route || route === "direct") continue;
    map.set(key, {
      domain,
      route: normalizeGeoRouteId(route, defaultExit),
    });
  }
  return [...map.values()].sort((a, b) =>
    geoDomainKey(a.domain).localeCompare(geoDomainKey(b.domain)),
  );
}

export function splitGeoRouteRows(
  rows: GeoRouteRow[],
  defaultExit = "",
  exitIds: Iterable<string> = [],
): { geoDomains: string[]; domainRoutes: { domain: string; route: string }[] } {
  const known = new Set(
    [...exitIds].map((id) => String(id || "").trim().toLowerCase()).filter(Boolean),
  );
  const geoSet = new Map<string, string>();
  const routeMap = new Map<string, { domain: string; route: string }>();

  for (const row of rows || []) {
    const domain = normalizeGeoRouteDomain(row.domain);
    const key = geoDomainKey(domain);
    if (!key) continue;
    const route = normalizeGeoRouteId(row.route, defaultExit);
    if (isDefaultGeoRoute(route, defaultExit) || (known.size > 0 && !known.has(route))) {
      geoSet.set(key, domain);
      continue;
    }
    routeMap.set(key, { domain, route });
  }

  for (const key of routeMap.keys()) geoSet.delete(key);

  return {
    geoDomains: [...geoSet.values()]
      .map((d) => d)
      .sort((a, b) => geoDomainKey(a).localeCompare(geoDomainKey(b))),
    domainRoutes: [...routeMap.values()].sort((a, b) =>
      geoDomainKey(a.domain).localeCompare(geoDomainKey(b.domain)),
    ),
  };
}

export function upsertGeoRouteRow(
  rows: GeoRouteRow[],
  domain: string,
  route: string,
  defaultExit = "",
): GeoRouteRow[] {
  const host = normalizeGeoRouteDomain(domain);
  const key = geoDomainKey(host);
  if (!key) return rows;
  const nextRoute = normalizeGeoRouteId(route, defaultExit);
  const map = new Map(
    rows.map((r) => [geoDomainKey(r.domain), { domain: r.domain, route: r.route }]),
  );
  map.set(key, { domain: host, route: nextRoute });
  return [...map.values()].sort((a, b) =>
    geoDomainKey(a.domain).localeCompare(geoDomainKey(b.domain)),
  );
}

export function removeGeoRouteRow(rows: GeoRouteRow[], domain: string): GeoRouteRow[] {
  const key = geoDomainKey(domain);
  return rows.filter((r) => geoDomainKey(r.domain) !== key);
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
    current.map((r) => [
      geoDomainKey(r.domain),
      {
        domain: normalizeGeoRouteDomain(r.domain),
        route: normalizeGeoRouteId(r.route, defaultExit),
      },
    ]),
  );
  for (const row of incoming) {
    const domain = normalizeGeoRouteDomain(row.domain);
    const key = geoDomainKey(domain);
    if (!key) continue;
    map.set(key, {
      domain,
      route: normalizeGeoRouteId(row.route, defaultExit),
    });
  }
  return [...map.values()].sort((a, b) =>
    geoDomainKey(a.domain).localeCompare(geoDomainKey(b.domain)),
  );
}
