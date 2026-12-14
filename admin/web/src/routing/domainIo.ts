/** Импорт/экспорт domain-routes.json. */

import { t } from "../i18n";
import type { DomainRoute } from "./types";

export function normalizeDomainRouteRows(raw: unknown): DomainRoute[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === "object") {
    const o = raw as { routes?: unknown[]; domain_routes?: unknown[] };
    if (Array.isArray(o.routes)) list = o.routes;
    else if (Array.isArray(o.domain_routes)) list = o.domain_routes;
  }
  const out: DomainRoute[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as { domain?: string; route?: string };
    const domain = String(row.domain || "")
      .trim()
      .toLowerCase()
      .replace(/^\./, "");
    const route = String(row.route || "")
      .trim()
      .toLowerCase();
    if (!domain || !route || seen.has(domain)) continue;
    seen.add(domain);
    out.push({ domain, route });
  }
  out.sort((a, b) => a.domain.localeCompare(b.domain));
  return out;
}

export function downloadDomainRoutesJson(rows: DomainRoute[]): void {
  const payload = {
    type: "domain-routes",
    version: 1,
    routes: rows.map((r) => ({ domain: r.domain, route: r.route })),
  };
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "domain-routes.json";
  a.click();
  URL.revokeObjectURL(url);
}

export async function importDomainRoutesConfirm(
  incoming: DomainRoute[],
  current: DomainRoute[],
): Promise<{ rows: DomainRoute[]; replace: boolean } | null> {
  if (!incoming.length) return null;
  const { confirmDialog } = await import("../ui/confirmDialog");
  const replace = await confirmDialog(
    t("domains.import_confirm", { n: incoming.length, cur: current.length }),
  );
  if (replace) return { rows: incoming, replace: true };
  const map = new Map(current.map((r) => [r.domain, r.route]));
  for (const row of incoming) map.set(row.domain, row.route);
  const rows = [...map.entries()]
    .map(([domain, route]) => ({ domain, route }))
    .sort((a, b) => a.domain.localeCompare(b.domain));
  return { rows, replace: false };
}