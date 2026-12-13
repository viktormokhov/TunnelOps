/** Вкладка обзора: dashboard, схема потока, route-test. */

import { useQuery } from "@tanstack/react-query";
import { FormEvent, useEffect, useState } from "react";

import { api } from "../../api";
import { formatLocaleDateTime } from "../../format";
import { t } from "../../i18n";
import { fetchDashboard, qk } from "../../queryClient";
import { RouteBadge } from "../../routing/badges";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import { RefreshButton } from "../../ui/RefreshButton";
import { DashboardExitsTable } from "./DashboardExitsTable";
import { IfaceLiveBars } from "./IfaceLiveBars";
import { RouteTestClientPicker } from "./RouteTestClientPicker";
import { TrafficFlowDiagram } from "./TrafficFlowDiagram";
import type { RouteTestResult } from "./types";

type Props = {
  active: boolean;
};

export function OverviewPanel({ active }: Props) {
  const { routing, showError } = useShell();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [domain, setDomain] = useState("");
  const [clientVpn, setClientVpn] = useState("");
  const [routeResult, setRouteResult] = useState<RouteTestResult | null>(null);
  const [routeHidden, setRouteHidden] = useState(true);
  const [routeBusy, setRouteBusy] = useState(false);
  const [ifacePoll, setIfacePoll] = useState(false);

  const dashQ = useQuery({
    queryKey: qk.dashboard,
    queryFn: fetchDashboard,
    enabled: active,
    staleTime: 5_000,
    refetchInterval: active && autoRefresh ? 30_000 : false,
  });
  const data = dashQ.data ?? null;

  useEffect(() => {
    if (!active) {
      setIfacePoll(false);
      return;
    }
    const sync = () => {
      setIfacePoll(!document.hidden);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [active]);

  const onRefresh = () => {
    withBusy(refreshBusy, setRefreshBusy, async () => {
      await dashQ.refetch();
    }).catch(() => {});
  };

  const onRouteTest = (e: FormEvent) => {
    e.preventDefault();
    const dom = domain.trim();
    if (!dom) {
      showError(t("routes.need_domain"));
      return;
    }
    withBusy(routeBusy, setRouteBusy, async () => {
      const params = new URLSearchParams({ domain: dom });
      if (clientVpn.trim()) params.set("vpn_ip", clientVpn.trim());
      try {
        const raw = (await api(`/api/route-test?${params}`)) as
          | RouteTestResult
          | null;
        if (raw) {
          setRouteResult(raw);
          setRouteHidden(false);
        }
      } catch (err) {
        setRouteResult(null);
        setRouteHidden(true);
        showError(
          `${t("s.38642cdaf1")}${err instanceof Error ? err.message : err}`,
        );
      }
    }).catch(() => {});
  };

  const updatedHint = data
    ? `${t("common.updated")}${formatLocaleDateTime(data.updated_at)}${t("common.nodes_mid")}${data.exits_healthy || 0}/${data.exits_total || 0}${t("dash.clients_ok_mid")}${data.clients_count || 0}`
    : "";

  return (
    <>
      <h2 className="panel-title">{t("nav.overview")}</h2>
      <div className="toolbar dashboard-toolbar">
        <RefreshButton
          id="refresh-dashboard"
          busy={refreshBusy || dashQ.isFetching}
          onClick={onRefresh}
        />
        <span id="dashboard-updated" className="hint">
          {updatedHint}
        </span>
        <label className="toggle-inline">
          <input
            type="checkbox"
            className="ui-toggle"
            id="dashboard-auto-refresh"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
          />
          <span className="toggle-ui" />{" "}
          <span>{t("common.auto_30s")}</span>
        </label>
      </div>
      {data ? (
        <div
          className="dashboard-card dashboard-card-wide traffic-flow-card"
          id="traffic-flow-card"
        >
          <TrafficFlowDiagram
            data={data}
            routing={routing}
            active={active}
          />
        </div>
      ) : null}
      <div className="dashboard-card dashboard-card-wide" id="iface-live-card">
        <IfaceLiveBars poll={ifacePoll} />
      </div>
      <div className="dashboard-grid">
        {data ? <DashboardExitsTable exits={data.exits || []} /> : null}
        <div className="dashboard-card dashboard-card-wide dashboard-card-route-test">
          <h3 className="section-subtitle">{t("routes.test")}</h3>
          <p className="hint">{t("routes.test_hint")}</p>
          <form
            id="route-test-form"
            className="route-test-form"
            onSubmit={onRouteTest}
          >
            <label className="ui-field">
              <span className="ui-field-label">{t("common.domain")}</span>
              <input
                type="text"
                id="route-test-domain"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="example.com"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.client")}</span>
              <RouteTestClientPicker
                clients={data?.clients || []}
                value={clientVpn}
                onChange={setClientVpn}
              />
            </label>
            <button type="submit" className="primary" disabled={routeBusy}>
              {t("common.check")}
            </button>
          </form>
          <div
            id="route-test-result"
            className={`route-test-result${routeHidden ? " hidden" : ""}`}
            role="status"
          >
            {routeResult && routing ? (
              <div className="route-test-rows">
                <div className="route-test-row">
                  <span className="route-test-label">Маршрут</span>
                  <span className="route-test-value">
                    <RouteBadge
                      snapshot={routing}
                      route={routeResult.route || ""}
                    />
                  </span>
                </div>
                <div className="route-test-row">
                  <span className="route-test-label">{t("common.domain")}</span>
                  <span className="route-test-value">
                    <strong>{routeResult.domain}</strong>
                  </span>
                </div>
                <div className="route-test-row">
                  <span className="route-test-label">{t("common.client")}</span>
                  <span className="route-test-value">
                    {routeResult.vpn_ip ? (
                      <code>{routeResult.vpn_ip}</code>
                    ) : (
                      t("common.globally")
                    )}
                  </span>
                </div>
                <div className="route-test-row">
                  <span className="route-test-label">Outbound</span>
                  <span className="route-test-value">
                    {routeResult.outbound ? (
                      <code>{routeResult.outbound}</code>
                    ) : (
                      "—"
                    )}
                  </span>
                </div>
                <div className="route-test-row">
                  <span className="route-test-label">Правило</span>
                  <span className="route-test-value">
                    {routeResult.reason || "—"}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
