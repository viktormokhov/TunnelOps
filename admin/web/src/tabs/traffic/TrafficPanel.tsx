/** Вкладка «Трафик»: интерфейсы и WireGuard-клиенты по периодам. */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { formatBytes, formatLocaleDateTime } from "../../format";
import { lang, t, uiSortLocale } from "../../i18n";
import { fetchTraffic, qk } from "../../queryClient";
import { withBusy } from "../../ui/busy";
import { ColFilterTh, type ColFacet } from "../../ui/ColFilterTh";
import { RefreshButton } from "../../ui/RefreshButton";
import type {
  TrafficPeriod,
  TrafficRow,
  TrafficStats,
} from "./types";

type Props = {
  active: boolean;
};

type SortKey = "client" | "vpn_ip" | "rx" | "tx" | "total";

type Sort = {
  key: SortKey;
  dir: "asc" | "desc";
};

const PERIODS: { id: TrafficPeriod; key: string }[] = [
  { id: "day", key: "common.day" },
  { id: "week", key: "common.week" },
  { id: "month", key: "common.month" },
  { id: "all", key: "common.all_time" },
];

const ZERO: TrafficStats = { rx: 0, tx: 0, total: 0 };

function periodStats(row: TrafficRow, period: TrafficPeriod): TrafficStats {
  return row.periods?.[period] || row.current || ZERO;
}

function sortClients(
  rows: TrafficRow[],
  sort: Sort,
  period: TrafficPeriod,
): TrafficRow[] {
  const dir = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === "client") {
      return dir * (a.name || "").localeCompare(b.name || "", uiSortLocale());
    }
    if (sort.key === "vpn_ip") {
      return (
        dir *
        (a.vpn_ip || "").localeCompare(b.vpn_ip || "", "en", { numeric: true })
      );
    }
    const key = sort.key;
    return dir * ((periodStats(a, period)[key] || 0) - (periodStats(b, period)[key] || 0));
  });
}

export function TrafficPanel({ active }: Props) {
  const [period, setPeriod] = useState<TrafficPeriod>("day");
  const [ifaceFilter, setIfaceFilter] = useState<Set<string>>(new Set());
  const [clientFilter, setClientFilter] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>({ key: "total", dir: "desc" });
  const [busy, setBusy] = useState(false);

  const trafficQ = useQuery({
    queryKey: qk.traffic,
    queryFn: fetchTraffic,
    enabled: active,
  });
  const data = trafficQ.data ?? null;

  const onRefresh = () => {
    withBusy(busy, setBusy, async () => {
      await trafficQ.refetch();
    }).catch(() => {});
  };

  const toggle =
    (set: Set<string>, setSet: (next: Set<string>) => void) =>
    (value: string, checked: boolean) => {
      const next = new Set(set);
      if (checked) next.add(value);
      else next.delete(value);
      setSet(next);
    };

  const facetsOf = (rows: TrafficRow[], name: (r: TrafficRow) => string) =>
    rows.map(
      (row): ColFacet => ({
        value: name(row),
        count: periodStats(row, period).total,
      }),
    );

  const ifaceName = (r: TrafficRow) => r.label || r.id || "";
  const clientName = (r: TrafficRow) => r.name || r.vpn_ip || "";
  const allIfaces = data?.interfaces || [];
  const allClients = data?.clients || [];
  const ifaces = ifaceFilter.size
    ? allIfaces.filter((r) => ifaceFilter.has(ifaceName(r)))
    : allIfaces;
  const clients = sortClients(
    clientFilter.size
      ? allClients.filter((r) => clientFilter.has(clientName(r)))
      : allClients,
    sort,
    period,
  );

  const onSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "vpn_ip" ? "asc" : "desc" },
    );

  const en = lang() === "en";
  const rxLabel = en ? "↓ Received" : "↓ Получено";
  const txLabel = en ? "↑ Sent" : "↑ Отправлено";
  const totalLabel = en ? "Total" : "Всего";

  const sortTh = (key: SortKey, label: string, className = "") => (
    <th
      className={`th-sortable${className ? ` ${className}` : ""}`.trim()}
      onClick={() => onSort(key)}
    >
      {label}
      {sort.key === key ? (
        <span className="sort-mark is-active">
          {sort.dir === "asc" ? "↑" : "↓"}
        </span>
      ) : (
        <span className="sort-mark">↕</span>
      )}
    </th>
  );

  const updated = data
    ? `${t("common.updated")}${formatLocaleDateTime(data.updated_at)}${t("common.snapshots_mid")}${data.snapshots_count || 0}`
    : "";

  return (
    <>
      <h2 className="panel-title">{t("nav.traffic")}</h2>
      <p className="hint">{t("traffic.lead")}</p>
      <div className="toolbar traffic-toolbar">
        <div className="period-tabs" id="traffic-period-tabs">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`period-tab${period === p.id ? " active" : ""}`}
              onClick={() => setPeriod(p.id)}
            >
              {t(p.key)}
            </button>
          ))}
        </div>
        <RefreshButton
          id="refresh-traffic"
          busy={busy || trafficQ.isFetching}
          onClick={onRefresh}
        />
        <span id="traffic-updated" className="hint">
          {updated}
        </span>
      </div>
      <h3 className="section-subtitle">{t("common.ifaces")}</h3>
      <div className="table-scroll">
        <table
          className="routing-table traffic-table"
          id="traffic-interfaces-table"
        >
          <thead>
            <tr>
              <ColFilterTh
                label={t("common.iface")}
                filterKey="iface"
                facets={facetsOf(allIfaces, ifaceName)}
                selected={ifaceFilter}
                onToggle={toggle(ifaceFilter, setIfaceFilter)}
                onAll={(items) =>
                  setIfaceFilter(new Set(items.map((i) => i.value)))
                }
                onNone={() => setIfaceFilter(new Set())}
              />
              <th className="num">{rxLabel}</th>
              <th className="num">{txLabel}</th>
              <th className="num">{totalLabel}</th>
            </tr>
          </thead>
          <tbody>
            {ifaces.length ? (
              ifaces.map((row) => {
                const p = periodStats(row, period);
                return (
                  <tr key={ifaceName(row)}>
                    <td className="traffic-name">
                      {row.flag ? (
                        <img
                          className="exit-flag-round"
                          src={`https://flagcdn.com/w80/${String(row.flag).toLowerCase()}.png`}
                          alt=""
                          width={16}
                          height={16}
                          loading="lazy"
                        />
                      ) : null}{" "}
                      <strong>{row.label}</strong>{" "}
                      <code className="muted">{row.id}</code>
                    </td>
                    <td className="num">{formatBytes(p.rx)}</td>
                    <td className="num">{formatBytes(p.tx)}</td>
                    <td className="num">
                      <strong>{formatBytes(p.total)}</strong>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={4} className="muted">
                  {en ? "No interface data" : "Нет данных по интерфейсам"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <h3 className="section-subtitle">{t("traffic.by_client")}</h3>
      <div className="table-scroll">
        <table className="routing-table traffic-table" id="traffic-clients-table">
          <thead>
            <tr>
              <ColFilterTh
                label={t("common.client")}
                filterKey="client"
                facets={facetsOf(allClients, clientName)}
                selected={clientFilter}
                onToggle={toggle(clientFilter, setClientFilter)}
                onAll={(items) =>
                  setClientFilter(new Set(items.map((i) => i.value)))
                }
                onNone={() => setClientFilter(new Set())}
              />
              {sortTh("vpn_ip", "VPN IP", "traffic-ip")}
              {sortTh("rx", rxLabel, "num")}
              {sortTh("tx", txLabel, "num")}
              {sortTh("total", totalLabel, "num")}
            </tr>
          </thead>
          <tbody>
            {clients.length ? (
              clients.map((row) => {
                const p = periodStats(row, period);
                return (
                  <tr key={`${row.vpn_ip}-${row.name}`}>
                    <td className="traffic-name">{row.name}</td>
                    <td className="traffic-ip">
                      <code>{row.vpn_ip}</code>
                    </td>
                    <td className="num">{formatBytes(p.rx)}</td>
                    <td className="num">{formatBytes(p.tx)}</td>
                    <td className="num">
                      <strong>{formatBytes(p.total)}</strong>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={5} className="muted">
                  {en ? "No WireGuard clients" : "Нет клиентов WireGuard"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
