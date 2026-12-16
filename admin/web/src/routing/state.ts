/** Нормализация и сборка exits из custom_exits. */

import type { ExitRow, RoutingSnapshot, RouteChoice } from "./types";

export function fallbackExitId(snapshot: RoutingSnapshot): string {
  if (snapshot.default_exit) return snapshot.default_exit;
  const first = (snapshot.custom_exits || [])[0];
  return (first && first.id) || "";
}

export function mergeLoadedRouting(
  data: RoutingSnapshot,
  prev: RoutingSnapshot | null,
): RoutingSnapshot {
  const prevTunnelById = Object.fromEntries(
    (prev?.exits || [])
      .filter((ex) => ex?.id && ex.tunnel_status)
      .map((ex) => [ex.id, ex.tunnel_status!]),
  );
  const exits = (data.exits || []).map((ex) => {
    if (!ex.tunnel_status && prevTunnelById[ex.id]) {
      return { ...ex, tunnel_status: prevTunnelById[ex.id] };
    }
    return ex;
  });
  const tunnelByIface = Object.fromEntries(
    exits
      .filter((ex) => ex.interface && ex.tunnel_status)
      .map((ex) => [ex.interface!, ex.tunnel_status!]),
  );
  const next: RoutingSnapshot = {
    ...data,
    custom_exits: data.custom_exits || [],
    exit_colors: data.exit_colors || {},
    exit_flags: data.exit_flags || {},
    domain_routes: data.domain_routes || [],
    ip_cidr_routes: data.ip_cidr_routes || [],
    fail_closed: data.fail_closed !== false,
    exits,
  };
  return rebuildRoutingExitsFromState(next, tunnelByIface);
}

export function rebuildRoutingExitsFromState(
  snapshot: RoutingSnapshot,
  tunnelByIface: Record<string, NonNullable<ExitRow["tunnel_status"]>> | null = null,
): RoutingSnapshot {
  const custom = snapshot.custom_exits || [];
  const prevById = Object.fromEntries(
    (snapshot.exits || []).filter((ex) => ex?.id).map((ex) => [ex.id, ex]),
  );
  const ifaceStatus =
    tunnelByIface ||
    Object.fromEntries(
      (snapshot.exits || [])
        .filter((ex) => ex.interface && ex.tunnel_status)
        .map((ex) => [ex.interface!, ex.tunnel_status!]),
    );
  const builtinFromApi = (snapshot.exits || []).filter((ex) => ex.builtin);
  const builtin = builtinFromApi.length ? builtinFromApi : [];
  const exits: ExitRow[] = [...builtin, ...custom.map((row) => ({ ...row, builtin: false }))].map(
    (ex) => {
      const prev = prevById[ex.id] || {};
      const proto = String(ex.protocol || prev.protocol || "awg").toLowerCase();
      const tunnel_status =
        proto === "vless-reality"
          ? ex.tunnel_status || prev.tunnel_status || null
          : ex.interface
            ? ifaceStatus[ex.interface] || ex.tunnel_status || prev.tunnel_status || null
            : null;
      return {
        ...ex,
        protocol: ex.protocol || prev.protocol || "awg",
        tunnel_status,
      };
    },
  );
  const route_choices: RouteChoice[] = [
    { id: "direct", label: "Direct", outbound: "direct" },
    ...exits.map((ex) => ({
      id: ex.id,
      label: ex.label,
      outbound: ex.outbound,
    })),
  ];
  return { ...snapshot, exits, route_choices };
}

export function removeCustomExitLocal(snapshot: RoutingSnapshot, id: string): RoutingSnapshot {
  const custom_exits = (snapshot.custom_exits || []).filter((row) => row.id !== id);
  let default_exit = snapshot.default_exit;
  if (default_exit === id) {
    const next = custom_exits[0];
    default_exit = next ? next.id : "";
  }
  const domain_routes = (snapshot.domain_routes || []).filter((row) => row.route !== id);
  const ip_cidr_routes = (snapshot.ip_cidr_routes || []).filter((row) => row.route !== id);
  const exit_colors = { ...(snapshot.exit_colors || {}) };
  delete exit_colors[id];
  const exit_flags = { ...(snapshot.exit_flags || {}) };
  delete exit_flags[id];
  const base = {
    ...snapshot,
    custom_exits,
    default_exit,
    domain_routes,
    ip_cidr_routes,
    exit_colors,
    exit_flags,
  };
  return rebuildRoutingExitsFromState(base);
}

export function draftFromSnapshot(snapshot: RoutingSnapshot): RoutingSnapshot {
  return {
    default_exit: snapshot.default_exit,
    exit_colors: { ...(snapshot.exit_colors || {}) },
    exit_flags: { ...(snapshot.exit_flags || {}) },
    domain_routes: [...(snapshot.domain_routes || [])],
    ip_cidr_routes: (snapshot.ip_cidr_routes || []).map((r) => ({
      ...r,
      cidrs: [...(r.cidrs || [])],
    })),
    custom_exits: (snapshot.custom_exits || []).map((r) => ({ ...r })),
    fail_closed: snapshot.fail_closed !== false,
    dpi_bypass: {
      mode: snapshot.dpi_bypass?.mode || "off",
      domains: [...(snapshot.dpi_bypass?.domains || [])],
    },
    exits: snapshot.exits,
    route_choices: snapshot.route_choices,
  };
}