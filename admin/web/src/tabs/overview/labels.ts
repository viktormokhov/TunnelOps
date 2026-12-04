/** Подписи маршрутов с учётом dashboard и routing settings. */

import { t } from "../../i18n";
import { exitColor } from "../../routing/badges";
import type { RoutingSnapshot } from "../../routing/types";
import type { DashboardData } from "./types";

export function dashboardRouteLabel(
  routing: RoutingSnapshot | null,
  dashboard: DashboardData | null,
  route: string,
): string {
  if (!route) return t("common.default");
  if (routing) {
    const fromRouting = (routing.exits || []).find((ex) => ex.id === route);
    if (fromRouting) return fromRouting.label;
  }
  if (dashboard) {
    const fromDash = (dashboard.exits || []).find((ex) => ex.id === route);
    if (fromDash) return fromDash.label;
  }
  if (route === "direct") return "Direct";
  return route;
}

export function dashboardExitColor(
  routing: RoutingSnapshot | null,
  dashboard: DashboardData | null,
  id: string,
): string {
  if (routing) {
    const c = exitColor(routing, id);
    if (c) return c;
  }
  const ex = (dashboard?.exits || []).find((e) => e.id === id);
  return ex?.color || "";
}

export function fallbackExitId(
  routing: RoutingSnapshot | null,
  dashboard: DashboardData | null,
): string {
  if (routing?.default_exit) return routing.default_exit;
  if (dashboard?.default_exit) return dashboard.default_exit;
  const first = (routing?.custom_exits || [])[0];
  return (first && first.id) || "";
}