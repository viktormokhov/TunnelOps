/** Вкладка «Сервер»: health из dashboard. */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { t } from "../../i18n";
import { fetchDashboard, qk } from "../../queryClient";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import { RefreshButton } from "../../ui/RefreshButton";
import type { SystemHealth } from "../overview/types";
import { SystemHealthGrid } from "./SystemHealthGrid";

type Props = {
  active: boolean;
};

function healthSummary(health: SystemHealth): string {
  const ndpi = health.ndpi;
  const ndpiBit = ndpi
    ? ` · nDPI ${ndpi.loaded ? "ok" : ndpi.status || "down"}`
    : "";
  const disk = health.disk;
  return (
    `${t("health.containers_sp")}${health.containers_running || 0}/${health.containers_total || 0} · ` +
    `exit ${health.exits_healthy || 0}/${health.exits_total || 0}` +
    ndpiBit +
    (disk ? `${t("common.disk_mid")}${disk.used_percent}%` : "")
  );
}

export function HealthPanel({ active }: Props) {
  const { showError } = useShell();
  const [busy, setBusy] = useState(false);
  const dashQ = useQuery({
    queryKey: qk.dashboard,
    queryFn: fetchDashboard,
    enabled: active,
    staleTime: 5_000,
  });
  const health = dashQ.data?.health ?? null;
  const summary = health ? healthSummary(health) : "";
  const loading = dashQ.isLoading || (dashQ.isFetching && !health);
  const err = dashQ.isError
    ? String(dashQ.error instanceof Error ? dashQ.error.message : dashQ.error)
    : "";

  const onRefresh = () => {
    withBusy(busy, setBusy, async () => {
      await dashQ.refetch({ throwOnError: true });
    }).catch((err) =>
      showError(String(err instanceof Error ? err.message : err)),
    );
  };

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.server")}</h2>
        <RefreshButton
          id="refresh-health"
          busy={busy || dashQ.isFetching}
          onClick={onRefresh}
        />
      </div>
      {summary ? (
        <p id="health-summary" className="hint health-summary-line">
          {summary}
        </p>
      ) : null}
      <div
        className="dashboard-card dashboard-card-wide health-card"
        id="system-health-card"
      >
        <div className="health-grid" id="system-health-grid" aria-live="polite">
          {loading ? (
            <div className="health-empty" role="status" aria-busy="true" aria-label={t("common.loading")}>
              <div className="health-skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </div>
          ) : err || !health ? (
            <div className="health-empty" role={err ? "alert" : "status"}>
              <p className="health-empty-title">
                {err ? t("health.load_failed") : t("health.no_server")}
              </p>
              <p className={`health-empty-text${err ? " is-err" : ""}`}>
                {err || t("health.no_server_hint")}
              </p>
              <button type="button" className="primary" onClick={onRefresh}>
                {t("common.refresh")}
              </button>
            </div>
          ) : (
            <SystemHealthGrid
              health={health}
              onUpdated={() => {
                void dashQ.refetch();
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
