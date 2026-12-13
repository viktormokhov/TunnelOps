/** SVG-схема потока трафика на обзоре. */

import type { CSSProperties } from "react";

import { lang, t } from "../../i18n";
import type { RoutingSnapshot } from "../../routing/types";
import { formatBytes } from "../../format";
import {
  dashboardExitColor,
  dashboardRouteLabel,
  fallbackExitId,
} from "./labels";
import type { DashboardClient, DashboardData, DashboardExit } from "./types";
import {
  TF_ICONS,
  TfDirectBypassPaths,
  TfForkSvg,
  TfLinkSvg,
} from "./trafficFlowSvg";
import { useTrafficBypass } from "./useTrafficBypass";

function isDashboardClientOnline(client: DashboardClient): boolean {
  if (client.enabled === false) return false;
  const age = client.handshake_age_sec;
  if (age == null || age === undefined) return false;
  return age < 300;
}

function trafficFlowIntensity(totalBytes: number, onlineCount: number): string {
  if (!onlineCount) return "idle";
  if (totalBytes > 500 * 1024 * 1024) return "high";
  if (totalBytes > 50 * 1024 * 1024) return "medium";
  return "low";
}

function TfGwConnector() {
  return (
    <div className="tf-gw-connector" aria-hidden>
      <div className="tf-gw-connector-line" />
      <span className="tf-gw-connector-arrow">▼</span>
    </div>
  );
}

function gatewayNodeLabel(): string {
  return lang() === "en" ? "Gateway · Enter" : "Шлюз · Enter";
}

function policyTunnelTag(): string {
  return lang() === "en" ? "tunnel" : "туннель";
}

function policyDirectMatch(): string {
  return lang() === "en"
    ? ".ru / .su / .рф and the rest"
    : ".ru / .su / .рф и остальное";
}

function policyDirectDest(): string {
  return lang() === "en" ? "→ straight to the internet" : "→ интернет напрямую";
}

function tunLayerDesc(): string {
  return lang() === "en" ? "tunnel traffic only" : "только туннельный трафик";
}

type GatewayProps = {
  isLive: boolean;
  onlineCount: number;
  clientCount: number;
  defaultExitLabel: string;
  exitsHealthy: number;
  exitsTotal: number;
  trafficHint: string;
  policy: NonNullable<DashboardData["routing_policy"]>;
};

function GatewayInner({
  isLive,
  onlineCount,
  clientCount,
  defaultExitLabel,
  exitsHealthy,
  exitsTotal,
  trafficHint,
  policy,
}: GatewayProps) {
  const liveCls = isLive ? " is-active" : "";
  const peersMeta = isLive
    ? `${onlineCount} peer${onlineCount === 1 ? "" : "s"}${t("dash.online_suf")}`
    : `${clientCount} peer${clientCount === 1 ? "" : "s"}${t("dash.pool_suf")}`;
  const exitMeta = exitsTotal
    ? `${exitsHealthy}/${exitsTotal} exit OK · default ${defaultExitLabel}`
    : "exit: —";
  const geo = policy?.geo_blocked ?? 0;
  const cidrCnt = policy?.ip_cidr_routes ?? 0;
  const domainCnt = policy?.domain_routes ?? 0;
  const clientRoutes = policy?.client_routes ?? 0;
  const policyCounts =
    [
      geo ? `geo ${geo}` : "",
      cidrCnt ? `cidr ${cidrCnt}` : "",
      domainCnt ? `domain ${domainCnt}` : "",
      clientRoutes ? `client ${clientRoutes}` : "",
    ]
      .filter(Boolean)
      .join(" · ") || "geo-only";

  return (
    <div className="tf-gateway-stack">
      <div className={`tf-gw-layer tf-gw-awg${liveCls}`}>
        <span className="tf-gw-layer-name">awg0 · wg-plain</span>
        <span className="tf-gw-layer-desc">
          Amnezia :997 · WG :995 · VPN pool from config
        </span>
        <span className={`tf-gw-layer-meta${isLive ? "" : " muted-meta"}`}>
          {peersMeta}
        </span>
      </div>
      <TfGwConnector />
      <div className={`tf-gw-layer tf-gw-route tf-gw-singbox${liveCls}`}>
        <span className="tf-gw-layer-name">sing-box · policy</span>
        <div className="tf-gw-policy">
          <div className="tf-gw-policy-line tf-gw-policy-tunnel">
            <span className="tf-gw-policy-tag tunnel">
              <i className="dot tunnel" />
              {policyTunnelTag()}
            </span>
            <span className="tf-gw-policy-match">
              geo-blocked · IP CIDR · domain · client routes
            </span>
            <span className="tf-gw-policy-count">{policyCounts}</span>
            <span className="tf-gw-policy-dest">
              → exit ({defaultExitLabel})
            </span>
          </div>
          <div className="tf-gw-policy-line tf-gw-policy-direct">
            <span className="tf-gw-policy-tag direct">
              <i className="dot direct" />
              direct
            </span>
            <span className="tf-gw-policy-match">{policyDirectMatch()}</span>
            <span className="tf-gw-policy-dest">{policyDirectDest()}</span>
          </div>
        </div>
      </div>
      <TfGwConnector />
      <div className={`tf-gw-layer tf-gw-tun${liveCls}`}>
        <span className="tf-gw-layer-name">tun0</span>
        <span className="tf-gw-layer-desc">{tunLayerDesc()}</span>
        <span className={`tf-gw-layer-meta${isLive ? "" : " muted-meta"}`}>
          {exitMeta}
        </span>
      </div>
      <span
        className={`tf-node-badge${isLive ? " live" : ""}`}
        style={{ marginTop: "0.45rem", alignSelf: "center" }}
      >
        {trafficHint}
      </span>
    </div>
  );
}

type Props = {
  data: DashboardData;
  routing: RoutingSnapshot | null;
  active: boolean;
};

export function TrafficFlowDiagram({ data, routing, active }: Props) {
  useTrafficBypass(active);

  const clients = data.clients || [];
  const allExits = data.exits || [];
  const tunnelExits = allExits.filter(
    (ex) => ex && ex.id && ex.id !== "direct" && ex.id !== "reject",
  );
  const defaultExit =
    data.default_exit || fallbackExitId(routing, data);
  const onlineClients = clients.filter(isDashboardClientOnline);
  const totalTraffic = clients.reduce(
    (sum, row) => sum + (Number(row.traffic_day_total) || 0),
    0,
  );
  const intensity = trafficFlowIntensity(totalTraffic, onlineClients.length);
  const isLive = onlineClients.length > 0;
  const trafficHint = totalTraffic
    ? `↓↑ ${formatBytes(totalTraffic)}${t("dash.today_suf")}`
    : t("dash.traffic_today_empty");

  const exitUsage: Record<string, number> = {};
  clients.forEach((row) => {
    const route = row.client_exit || defaultExit;
    if (!route || route === "direct" || route === "reject") return;
    exitUsage[route] = (exitUsage[route] || 0) + 1;
  });

  const shownExits: DashboardExit[] = tunnelExits.length ? tunnelExits : [];
  const forkActive = shownExits.map(
    (ex) => ex.id === defaultExit || (exitUsage[ex.id] || 0) > 0,
  );

  const defLabel = dashboardRouteLabel(routing, data, defaultExit);

  return (
    <>
      <div className="traffic-flow-header">
        <h3 className="section-subtitle">{t("dash.flow")}</h3>
        <span className="traffic-flow-legend" id="traffic-flow-legend">
          <span
            dangerouslySetInnerHTML={{
              __html:
                t("s.ba7e22139f") +
                t("s.d84f614276") +
                t("s.b48a4d3fe6") +
                `<span class="muted">default exit: ${defLabel.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>`,
            }}
          />
        </span>
      </div>
      <div
        className="traffic-flow-diagram"
        id="traffic-flow-diagram"
        aria-label={t("dash.flow_aria")}
      >
        <div className={`tf-flow-wrap tf-intensity-${intensity}`}>
          <div className="tf-pipeline">
            <div className={`tf-node tf-node-clients${isLive ? " is-live" : ""}`}>
              <div className="tf-node-icon">{TF_ICONS.clients}</div>
              <div className="tf-node-label">VPN</div>
              <div className="tf-node-sublabel">AWG · awg0</div>
              <span className={`tf-node-badge${isLive ? " live" : ""}`}>
                {onlineClients.length} / {clients.length}
                {t("dash.online_suf")}
              </span>
            </div>
            <div className="tf-link tf-link-in">
              <TfLinkSvg kind="in" />
            </div>
            <div
              className={`tf-node tf-node-gateway${isLive ? " is-live" : ""}`}
            >
              <div className="tf-node-label">{gatewayNodeLabel()}</div>
              <GatewayInner
                isLive={isLive}
                onlineCount={onlineClients.length}
                clientCount={clients.length}
                defaultExitLabel={defLabel}
                exitsHealthy={data.exits_healthy || 0}
                exitsTotal={data.exits_total || 0}
                trafficHint={trafficHint}
                policy={data.routing_policy || {}}
              />
            </div>
            <div className="tf-link tf-link-fork">
              <TfForkSvg activeFlags={forkActive} />
            </div>
            <div className="tf-node tf-node-exits">
              <div className="tf-exits-stack">
                {shownExits.map((ex) => {
                  const isDefault = ex.id === defaultExit;
                  const users = exitUsage[ex.id] || 0;
                  const chipActive = isDefault || users > 0;
                  const statusCls = ex.healthy ? "ok" : "bad";
                  const statusText = ex.healthy ? "OK" : "down";
                  const usersHint = users
                    ? t("plural.clients_short", { n: users })
                    : "";
                  const chipColor = dashboardExitColor(routing, data, ex.id);
                  const style = chipColor
                    ? ({
                        ["--exit-color" as string]: chipColor,
                        borderColor: chipColor,
                      } as CSSProperties)
                    : undefined;
                  return (
                    <div
                      key={ex.id}
                      className={`tf-exit-chip tf-route-${ex.id}${chipActive ? " is-active" : ""}${isDefault ? " is-default" : ""}${ex.healthy === false ? " is-down" : ""}`}
                      style={style}
                    >
                      <span className="tf-exit-name">
                        {ex.label || dashboardRouteLabel(routing, data, ex.id)}
                      </span>
                      <span className={`tf-exit-status ${statusCls}`}>
                        {statusText}
                        {usersHint ? ` · ${usersHint}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="tf-link tf-link-merge">
              <TfLinkSvg kind="merge" />
            </div>
            <div
              className={`tf-node tf-node-internet${isLive ? " is-live" : ""}`}
            >
              <div className="tf-node-icon">{TF_ICONS.internet}</div>
              <div className="tf-node-label">
                {lang() === "en" ? "Internet" : "Интернет"}
              </div>
              <div className="tf-node-sublabel">tunnel + direct</div>
            </div>
          </div>
          <svg className="tf-direct-bypass-svg" aria-hidden>
            <TfDirectBypassPaths dim={!isLive} />
          </svg>
        </div>
      </div>
    </>
  );
}