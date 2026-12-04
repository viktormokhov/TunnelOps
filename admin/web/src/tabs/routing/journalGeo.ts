/** Хосты журнала: нормализация, apex и добавление в гео-блокировки. */

import { api } from "../../api";

const MULTI_TLD = new Set([
  "co.uk",
  "com.au",
  "co.jp",
  "com.br",
  "co.nz",
  "com.tr",
  "co.kr",
  "com.ua",
  "net.ru",
  "org.ru",
]);

const RU_ZONE = /\.(ru|su|xn--p1ai)$/i;

let geoCache: Set<string> | null = null;

export function normalizeJournalHost(raw: string | undefined): string {
  const host = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^\./, "")
    .split(":")[0];
  if (!host || host === "-" || host === "—") return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return "";
  if (!host.includes(".")) return "";
  return host;
}

/** `www.soundcloud.com` → `.soundcloud.com`. */
export function journalGeoApex(host: string): string {
  const h = normalizeJournalHost(host);
  if (!h) return "";
  const parts = h.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  let apex = parts.slice(-2).join(".");
  if (parts.length >= 3 && MULTI_TLD.has(apex)) apex = parts.slice(-3).join(".");
  return `.${apex}`;
}

/** Apex для кнопки «в гео»: только непустой и не .ru/.su/.рф. */
export function journalGeoTarget(host: string): string {
  if (!host || RU_ZONE.test(host)) return "";
  const geo = journalGeoApex(host);
  return geo && !RU_ZONE.test(geo) ? geo : "";
}

export async function loadGeoCache(force = false): Promise<Set<string>> {
  if (geoCache && !force) return geoCache;
  try {
    const data = (await api("/api/lists/geo")) as { items?: string[] } | null;
    geoCache = new Set(
      (data?.items || []).map((x) => String(x).replace(/^\./, "").toLowerCase()),
    );
  } catch {
    geoCache = new Set();
  }
  return geoCache;
}

export function geoCacheHas(host: string, cache: Set<string> | null): boolean {
  if (!host || !cache) return false;
  const h = host.replace(/^\./, "");
  if (cache.has(h)) return true;
  for (const zone of cache) {
    if (h === zone || h.endsWith(`.${zone}`)) return true;
  }
  return false;
}

/** POST /api/geo/add; `already` — домен уже в списке. */
export async function addJournalGeo(geo: string): Promise<{ already: boolean }> {
  const res = (await api("/api/geo/add", {
    method: "POST",
    body: JSON.stringify({ domain: geo, apply: true }),
  })) as { already?: boolean } | null;
  await loadGeoCache(true);
  return { already: !!res?.already };
}
