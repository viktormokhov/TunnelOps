/** Бейджи маршрутов и туннеля. */

import { formatHandshakeAge } from "../format";
import { t } from "../i18n";
import type { ExitRow, RoutingSnapshot, TunnelStatus } from "./types";

const HS_OK_MAX_SEC = 180;

function tunnelHealthy(status: TunnelStatus): boolean {
  if (typeof status.healthy === "boolean") return status.healthy;
  const age = status.handshake_age_sec;
  if (age != null) return age <= HS_OK_MAX_SEC;
  return Boolean(status.up);
}

function handshakeLabel(status: TunnelStatus): string {
  const raw = String(status.latest_handshake || "").trim();
  if (raw && raw.toLowerCase() !== "ok") return raw;
  return formatHandshakeAge(status.handshake_age_sec).text;
}

export function exitColor(snapshot: RoutingSnapshot, id: string): string {
  if (!id || id === "direct" || id === "reject") return "";
  const ex = (snapshot.exits || []).find((e) => e.id === id);
  return (ex && ex.color) || (snapshot.exit_colors || {})[id] || "";
}

export function routeLabel(snapshot: RoutingSnapshot, route: string): string {
  if (!route) return t("common.default");
  const fromRouting = (snapshot.exits || []).find((ex) => ex.id === route);
  if (fromRouting) return fromRouting.label;
  if (route === "direct") return "Direct";
  return route;
}

export function routeBadgeClass(route: string): string {
  if (!route || route === "direct") return "direct";
  if (route === "reject" || route === "block") return "pending";
  return "tunnel";
}

function hexToRgba(hex: string, alpha: number): string {
  const h = String(hex || "").replace("#", "").trim();
  if (h.length !== 6) return `rgba(148,163,184,${alpha})`;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function RouteBadge({
  snapshot,
  route,
}: {
  snapshot: RoutingSnapshot;
  route: string;
}) {
  const color = exitColor(snapshot, route);
  const label = routeLabel(snapshot, route);
  if (color) {
    return (
      <span
        className="route-badge route-badge-colored"
        style={{
          ["--exit-color" as string]: color,
          background: hexToRgba(color, 0.18),
          color,
        }}
      >
        <i className="dot" style={{ background: color }} />
        {label}
      </span>
    );
  }
  const cls = routeBadgeClass(route);
  const dotCls = cls === "pending" ? "direct" : cls;
  return (
    <span className={`route-badge ${cls}`}>
      <i className={`dot ${dotCls}`} />
      {label}
    </span>
  );
}

export function TunnelStatusBadge({ status }: { status?: TunnelStatus | null }) {
  if (!status) {
    return (
      <span dangerouslySetInnerHTML={{ __html: t("dash.tunnel_down_html") }} />
    );
  }
  const hs = handshakeLabel(status);
  const none = t("time.none");
  const title = [hs !== none ? hs : "", status.endpoint].filter(Boolean).join(" · ");
  if (!tunnelHealthy(status)) {
    const down = t("dash.tunnel_down");
    return (
      <span className="tunnel-status down" title={title || undefined}>
        {hs && hs !== none ? `${down} · ${hs}` : down}
      </span>
    );
  }
  return (
    <span className="tunnel-status up" title={title || undefined}>
      {hs && hs !== none ? hs : "up"}
    </span>
  );
}

export function HostReachBadge({ status }: { status?: TunnelStatus | null }) {
  const reach = status?.host_reachable;
  if (reach == null) {
    return <span className="muted">—</span>;
  }
  if (reach) {
    return <span className="tunnel-status up">{t("exits.host_up")}</span>;
  }
  return <span className="tunnel-status down">{t("exits.host_down")}</span>;
}

export function exitEndpointRaw(ex: ExitRow): string {
  const tunnel = ex.tunnel;
  if (tunnel?.endpoint) return String(tunnel.endpoint);
  const fromStatus = ex.tunnel_status?.endpoint;
  if (fromStatus) return String(fromStatus);
  return String((ex as { endpoint?: string }).endpoint || "");
}

export function exitEndpointHost(ex: ExitRow): string {
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]/);
    return m ? m[1] : s;
  }
  const idx = s.lastIndexOf(":");
  return idx > 0 ? s.slice(0, idx) : s;
}

export function exitEndpointPort(ex: ExitRow): string {
  const explicit = ex.listen_port || ex.port || ex.tunnel?.listen_port;
  if (explicit) return String(explicit);
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]:(\d+)$/);
    return m ? m[2] : "—";
  }
  const idx = s.lastIndexOf(":");
  if (idx <= 0) return "—";
  const port = s.slice(idx + 1);
  return /^\d+$/.test(port) ? port : "—";
}

export function exitTransport(ex: ExitRow): string {
  const explicit = ex.transport || ex.network || ex.tunnel?.transport || "";
  if (explicit) return String(explicit).toUpperCase();
  const proto = String(ex.protocol || "awg").toLowerCase();
  if (
    proto === "vless-reality" ||
    proto === "vless" ||
    proto === "hysteria2" ||
    proto === "tuic"
  ) {
    return "TCP";
  }
  return "UDP";
}

export function protoLabel(ex: ExitRow): string {
  const proto = String(ex.protocol || "awg").toLowerCase();
  const map: Record<string, string> = {
    awg: "AWG",
    amneziawg: "AWG",
    "vless-reality": "VLESS",
    hysteria2: "Hysteria2",
    tuic: "TUIC",
    ss2022: "SS2022",
    wireguard: "WG",
  };
  return map[proto] || proto.toUpperCase();
}