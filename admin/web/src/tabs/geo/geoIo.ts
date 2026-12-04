/** Нормализация и JSON импорт/экспорт гео-доменов. */

import { t } from "../../i18n";

export const GEO_JSON_TYPE = "geo-blocked-domains";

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
