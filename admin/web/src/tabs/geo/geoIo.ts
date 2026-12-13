/** Нормализация и JSON импорт/экспорт гео-доменов / geo-routes. */

import { t } from "../../i18n";
import { normalizeDomainRouteRows } from "../../routing/domainIo";
import {
  GEO_ROUTE_GLOBAL,
  mergeGeoRouteRows,
  normalizeGeoRouteDomain,
  normalizeGeoRouteId,
  type GeoRouteRow,
} from "./geoRoutes";

export const GEO_JSON_TYPE = "geo-blocked-domains";
export const GEO_ROUTES_JSON_TYPE = "geo-routes";

export function normalizeGeoDomain(raw: string): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s.startsWith("#")) return "";
  return s;
}

export function cleanGeoDomains(domains: string[]): string[] {
  return [...new Set(domains.map(normalizeGeoDomain).filter(Boolean))].sort();
}

export function mergeGeoDomains(
  existing: string[],
  incoming: string[],
  replace = false,
): string[] {
  const base = replace
    ? new Set<string>()
    : new Set(existing.map(normalizeGeoDomain).filter(Boolean));
  for (const d of incoming.map(normalizeGeoDomain).filter(Boolean)) base.add(d);
  return [...base].sort();
}

export function buildGeoDomainsJson(domains: string[]): string {
  return `${JSON.stringify(
    { version: 1, type: GEO_JSON_TYPE, domains: cleanGeoDomains(domains) },
    null,
    2,
  )}\n`;
}

export function parseGeoDomainsJson(raw: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `${t("err.bad_json_prefix")}${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(t("err.json_object"));
  }
  const obj = data as { type?: string; domains?: unknown };
  if (obj.type !== GEO_JSON_TYPE) {
    throw new Error(`${t("err.type_must")}${GEO_JSON_TYPE}"`);
  }
  if (!Array.isArray(obj.domains)) {
    throw new Error(t("err.domains_array"));
  }
  return cleanGeoDomains(obj.domains.map(String));
}

export function downloadGeoJson(domains: string[]): void {
  const blob = new Blob([buildGeoDomainsJson(domains)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "geo-blocked-domains.json";
  a.click();
  URL.revokeObjectURL(url);
}

export function buildGeoRoutesJson(rows: GeoRouteRow[]): string {
  const routes = rows
    .map((r) => ({
      domain: normalizeGeoRouteDomain(r.domain),
      route: normalizeGeoRouteId(r.route),
    }))
    .filter((r) => r.domain)
    .sort((a, b) => a.domain.localeCompare(b.domain));
  return `${JSON.stringify(
    { version: 1, type: GEO_ROUTES_JSON_TYPE, routes },
    null,
    2,
  )}\n`;
}

export function downloadGeoRoutesJson(rows: GeoRouteRow[]): void {
  const blob = new Blob([buildGeoRoutesJson(rows)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "geo-routes.json";
  a.click();
  URL.revokeObjectURL(url);
}

/** Новый geo-routes + legacy geo-blocked-domains / domain-routes. */
export function parseGeoRoutesJson(raw: string, defaultExit = ""): GeoRouteRow[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `${t("err.bad_json_prefix")}${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (Array.isArray(data)) {
    const asRoutes = normalizeDomainRouteRows(data).filter((r) => r.route !== "direct");
    if (asRoutes.length) {
      return mergeGeoRouteRows(
        [],
        asRoutes,
        defaultExit,
      );
    }
    return mergeGeoRouteRows(
      cleanGeoDomains(data.map(String)),
      [],
      defaultExit,
    );
  }
  if (!data || typeof data !== "object") {
    throw new Error(t("err.json_object"));
  }
  const obj = data as {
    type?: string;
    domains?: unknown;
    routes?: unknown;
    domain_routes?: unknown;
  };
  const type = String(obj.type || "").trim();

  if (type === GEO_ROUTES_JSON_TYPE || (!type && (obj.routes || obj.domain_routes))) {
    const list = normalizeDomainRouteRows(obj).filter((r) => r.route !== "direct");
    return mergeGeoRouteRows([], list, defaultExit);
  }
  if (type === GEO_JSON_TYPE || (!type && Array.isArray(obj.domains))) {
    if (!Array.isArray(obj.domains)) throw new Error(t("err.domains_array"));
    return mergeGeoRouteRows(
      cleanGeoDomains(obj.domains.map(String)),
      [],
      defaultExit,
    );
  }
  if (type === "domain-routes") {
    const list = normalizeDomainRouteRows(obj).filter((r) => r.route !== "direct");
    return mergeGeoRouteRows([], list, defaultExit);
  }
  throw new Error(`${t("err.type_must")}${GEO_ROUTES_JSON_TYPE}"`);
}

export { GEO_ROUTE_GLOBAL };
export type { GeoRouteRow };
