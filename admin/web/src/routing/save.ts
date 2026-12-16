/** Сохранение routing settings на сервер. */

import { api } from "../api";
import { mergeLoadedRouting } from "./state";
import type { RoutingSnapshot } from "./types";

export function routingPutBody(snapshot: RoutingSnapshot): Record<string, unknown> {
  return {
    default_exit: snapshot.default_exit || "",
    exit_colors: snapshot.exit_colors || {},
    exit_flags: snapshot.exit_flags || {},
    domain_routes: snapshot.domain_routes || [],
    ip_cidr_routes: snapshot.ip_cidr_routes || [],
    custom_exits: snapshot.custom_exits || [],
    fail_closed: snapshot.fail_closed !== false,
    dpi_bypass: snapshot.dpi_bypass || {},
  };
}

export async function putRoutingSettings(
  snapshot: RoutingSnapshot,
  opts?: { probeHealth?: boolean },
): Promise<{ steps?: string[] } | null> {
  const body = routingPutBody(snapshot);
  if (opts && opts.probeHealth === false) body.probe_health = false;
  const data = (await api("/api/routing/settings", {
    method: "PUT",
    body: JSON.stringify(body),
  })) as { steps?: string[] } | null;
  return data;
}

export async function fetchRoutingSettings(
  light: boolean,
  prev: RoutingSnapshot | null,
): Promise<RoutingSnapshot | null> {
  const qs = light ? "?light=1" : "";
  const raw = (await api(`/api/routing/settings${qs}`)) as RoutingSnapshot | null;
  if (!raw) return null;
  return mergeLoadedRouting(raw, prev);
}