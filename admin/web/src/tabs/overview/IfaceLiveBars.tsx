/** Полоски текущей загрузки интерфейсов. */

import { useCallback, useEffect, useState } from "react";

import { api } from "../../api";
import { formatBitrate, formatLocaleTime } from "../../format";
import { t } from "../../i18n";
import type { IfaceLiveRow } from "./types";

type Props = {
  poll: boolean;
};

export function IfaceLiveBars({ poll }: Props) {
  const [rows, setRows] = useState<IfaceLiveRow[]>([]);
  const [updated, setUpdated] = useState("");

  const refresh = useCallback(async () => {
    const data = (await api("/api/traffic/live")) as {
      interfaces?: IfaceLiveRow[];
      updated_at?: string;
    } | null;
    if (!data) return;
    setRows(Array.isArray(data.interfaces) ? data.interfaces : []);
    setUpdated(formatLocaleTime(data.updated_at));
  }, []);

  useEffect(() => {
    if (!poll) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), 2500);
    return () => clearInterval(id);
  }, [poll, refresh]);

  const sorted = [...rows].sort((a, b) =>
    String(a.id || "").localeCompare(String(b.id || "")),
  );
  const max = Math.max(1, ...sorted.map((r) => Number(r.total_bps) || 0));

  return (
    <>
      <div className="traffic-flow-header">
        <h3 className="section-subtitle">{t("dash.iface_load")}</h3>
        <span className="hint" id="iface-live-updated">
          {updated ? `${t("common.now_mid")}${updated}` : ""}
        </span>
      </div>
      <div
        id="iface-live-bars"
        className="iface-live-bars"
        aria-label={t("dash.iface_aria")}
      >
        {!sorted.length ? (
          <p className="hint">{t("traffic.no_iface")}</p>
        ) : (
          sorted.map((r) => {
            const id = String(r.id || "");
            const total = Number(r.total_bps) || 0;
            const pct = Math.min(100, Math.round((total / max) * 100));
            return (
              <div key={id} className="iface-live-row" data-id={id}>
                <div className="iface-live-name">
                  {r.label || r.id}{" "}
                  <code>{id}</code>
                </div>
                <div className="iface-live-track">
                  <div
                    className={`iface-live-fill${pct >= 80 ? " is-hot" : ""}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="iface-live-rate">{formatBitrate(total)}</div>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}