/** Вкладка «Сервер»: health из dashboard. */

import { useCallback, useEffect, useState } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { withBusy } from "../../ui/busy";
import type { DashboardData, SystemHealth } from "../overview/types";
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
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const raw = (await api("/api/dashboard")) as DashboardData | null;
    if (!raw) return;
    const h = raw.health ?? null;
    setHealth(h);
    setSummary(h ? healthSummary(h) : "");
  }, []);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const onRefresh = () => {
    withBusy(busy, setBusy, load).catch(() => {});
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
          disabled={busy}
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