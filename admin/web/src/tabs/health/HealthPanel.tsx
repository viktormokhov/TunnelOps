/** Вкладка «Сервер»: health из dashboard. */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { t } from "../../i18n";
import { fetchDashboard, qk } from "../../queryClient";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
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
      </div>
      <div className="toolbar dashboard-toolbar">
        <button
          type="button"
          id="refresh-health"
          className={busy || dashQ.isFetching ? "is-saving" : undefined}
          disabled={busy || dashQ.isFetching}
          aria-busy={busy || dashQ.isFetching}
          onClick={onRefresh}
        >
          {t("common.refresh")}
        </button>
        <span id="health-summary" className="hint">
          {summary}
        </span>
      </div>
      <div
        className="dashboard-card dashboard-card-wide health-card"
        id="system-health-card"
      >
        <div className="health-grid" id="system-health-grid" aria-live="polite">
          <SystemHealthGrid health={health} />
        </div>
      </div>
    </>
  );
}
