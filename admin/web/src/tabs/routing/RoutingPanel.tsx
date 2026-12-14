/** Вкладка «Логи»: журнал маршрутов с фасетами и живым обновлением.
 * Автообновление — setInterval 5s (не Query): гонки seq/facets. */

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../api";
import { lang, t, uiLocale } from "../../i18n";
import { RouteBadge, exitColor } from "../../routing/badges";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import { ColFilterTh, type ColFacet } from "../../ui/ColFilterTh";
import { confirmDialog } from "../../ui/confirmDialog";
import { RefreshButton } from "../../ui/RefreshButton";
import {
  addJournalGeo,
  geoCacheHas,
  journalGeoTarget,
  loadGeoCache,
  normalizeJournalHost,
} from "./journalGeo";
import type {
  FilterKey,
  RoutingEvent,
  RoutingFacets,
  RoutingLogResponse,
} from "./types";

type Props = {
  active: boolean;
};

type Filters = Record<FilterKey, Set<string>>;

type Query = {
  date: string;
  q: string;
  offset: number;
  filters: Filters;
};

type LoadOpts = {
  live?: boolean;
  refreshFacets?: boolean;
};

const PAGE = 100;
const SEARCH_DEBOUNCE_MS = 350;
const AUTO_MS = 5000;

const todayIso = () => new Date().toISOString().slice(0, 10);

const emptyFilters = (): Filters => ({
  client: new Set(),
  source_real: new Set(),
  type: new Set(),
  route: new Set(),
});

const emptyFacets = (): RoutingFacets => ({
  client: [],
  source_real: [],
  source_vpn: [],
  type: [],
  route: [],
});

const muted = <span className="muted">—</span>;

function sourceCell(e: RoutingEvent) {
  const vpn = (e.source_vpn || "").trim();
  const real = (e.source_real || "").trim();
  if (real) {
    const differs = !!vpn && vpn !== real;
    return (
      <>
        <code className="source-ip" title={differs ? `VPN: ${vpn}` : undefined}>
          {real}
        </code>
        {differs ? <div className="source-real-sub">{vpn}</div> : null}
      </>
    );
  }
  return vpn ? <code className="source-vpn">{vpn}</code> : muted;
}

export function RoutingPanel({ active }: Props) {
  const { routing, showError } = useShell();
  const [date, setDate] = useState(todayIso);
  const [search, setSearch] = useState("");
  const [auto, setAuto] = useState(true);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [facets, setFacets] = useState<RoutingFacets>(emptyFacets);
  const [data, setData] = useState<RoutingLogResponse | null>(null);
  const [geoHint, setGeoHint] = useState("");
  const [geoSet, setGeoSet] = useState<Set<string> | null>(null);
  const [geoBusy, setGeoBusy] = useState("");
  const [refreshBusy, setRefreshBusy] = useState(false);
  const queryRef = useRef<Query>({
    date,
    q: "",
    offset: 0,
    filters,
  });
  const facetsRef = useRef<RoutingFacets>(facets);
  const facetsDateRef = useRef("");
  const seqRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const load = useCallback(async (opts: LoadOpts = {}) => {
    const q = queryRef.current;
    const live = q.date === todayIso() ? true : opts.live !== false;
    const needFacets =
      opts.refreshFacets === true ||
      facetsDateRef.current !== q.date ||
      !facetsRef.current.client.length;
    const params = new URLSearchParams({
      date: q.date,
      offset: String(q.offset),
      limit: String(PAGE),
    });
    if (needFacets || live) params.set("live", "true");
    if (needFacets) params.set("include_facets", "true");
    if (q.q) params.set("q", q.q);
    if (q.filters.client.size) params.set("clients", [...q.filters.client].join(","));
    if (q.filters.route.size) params.set("routes", [...q.filters.route].join(","));
    if (q.filters.type.size) params.set("types", [...q.filters.type].join(","));
    if (q.filters.source_real.size) {
      params.set("source_real", [...q.filters.source_real].join(","));
    }
    const seq = ++seqRef.current;
    let next: RoutingFacets | null = null;
    try {
      const raw = (await api(`/api/routing?${params}`)) as RoutingLogResponse | null;
      if (!raw || seq !== seqRef.current) return;
      next = raw.facets ?? null;
      if (!next && needFacets) {
        const f = (await api(
          `/api/routing/facets?date=${encodeURIComponent(q.date)}&live=false`,
        )) as { facets?: RoutingFacets } | null;
        next = f?.facets ?? null;
      }
      if (seq !== seqRef.current) return;
      if (next) {
        facetsRef.current = next;
        facetsDateRef.current = q.date;
        setFacets(next);
      }
      setGeoHint("");
      setData(raw);
      const cache = await loadGeoCache();
      if (seq === seqRef.current) setGeoSet(new Set(cache));
    } catch (err) {
      if (seq !== seqRef.current) return;
      setData({
        date: q.date,
        offset: q.offset,
        limit: PAGE,
        total: 0,
        events: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  const apply = useCallback(
    (patch: Partial<Query>, opts: LoadOpts) => {
      queryRef.current = { ...queryRef.current, ...patch };
      void load(opts);
    },
    [load],
  );

  useEffect(() => {
    if (active) void load({ live: true });
  }, [active, load]);

  useEffect(() => {
    if (!active || !auto) return;
    const id = window.setInterval(() => void load({ live: true }), AUTO_MS);
    return () => clearInterval(id);
  }, [active, auto, load]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const flushSearch = (value: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    apply({ q: value.trim(), offset: 0 }, { live: false });
  };

  const onSearch = (value: string) => {
    setSearch(value);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => flushSearch(value),
      SEARCH_DEBOUNCE_MS,
    );
  };

  const onDate = (value: string) => {
    const day = value || todayIso();
    const cleared = emptyFilters();
    setDate(day);
    setFilters(cleared);
    apply(
      { date: day, offset: 0, filters: cleared },
      { refreshFacets: true, live: true },
    );
  };

  const setFilter = (key: FilterKey, next: Set<string>) => {
    const nextFilters = { ...queryRef.current.filters, [key]: next };
    setFilters(nextFilters);
    apply({ filters: nextFilters, offset: 0 }, { live: false });
  };

  const onToggle = (key: FilterKey) => (value: string, checked: boolean) => {
    const next = new Set(queryRef.current.filters[key]);
    if (checked) next.add(value);
    else next.delete(value);
    setFilter(key, next);
  };

  const onAll = (key: FilterKey) => (items: ColFacet[]) =>
    setFilter(key, new Set(items.map((i) => i.value)));

  const onRefresh = () => {
    withBusy(refreshBusy, setRefreshBusy, async () => {
      facetsDateRef.current = "";
      await load({ refreshFacets: true, live: true });
    }).catch(() => {});
  };

  const onGeoAdd = async (geo: string) => {
    const cache = await loadGeoCache();
    if (geoCacheHas(geo, cache)) {
      setGeoSet(new Set(cache));
      setGeoHint(`${t("geo.already_prefix")}${geo}`);
      return;
    }
    if (!(await confirmDialog(`${t("common.add_sp")}${geo}${t("geo.apply_confirm_suffix")}`))) {
      return;
    }
    setGeoBusy(geo);
    try {
      const res = await addJournalGeo(geo);
      setGeoSet(new Set(await loadGeoCache()));
      setGeoHint(
        `${res.already ? t("geo.already_prefix") : t("geo.added_prefix")}${geo}`,
      );
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    } finally {
      setGeoBusy("");
    }
  };

  const dnsCell = (e: RoutingEvent) => {
    const host = normalizeJournalHost(e.dns || e.sniffed);
    if (!host) return muted;
    const geo = e.route === "direct" ? journalGeoTarget(host) : "";
    if (!geo) return <span className="dns-name">{host}</span>;
    const inGeo = geoCacheHas(geo, geoSet);
    return (
      <button
        type="button"
        className={`dns-name dns-geo-add${inGeo ? " in-geo" : ""}`}
        disabled={geoBusy === geo}
        title={
          inGeo
            ? t("geo.already_geo")
            : `${t("common.add_sp")}${geo}${t("geo.to_blocks")}`
        }
        onClick={() => void onGeoAdd(geo)}
      >
        {host}
      </button>
    );
  };

  const events = data?.events || [];
  const total = data?.total || 0;
  const limit = data?.limit || PAGE;
  const offset = data?.offset || 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  const sourceFacets = facets.source_real.length
    ? facets.source_real
    : facets.source_vpn;

  let hint = geoHint;
  if (!hint && data) {
    if (data.error) hint = t("logs.error_prefix") + data.error;
    else if (!total) hint = data.hint || `${t("common.no_entries_for")}${data.date}.`;
    else {
      hint = `${t("common.date_prefix")}${data.date}${t("common.total_mid")}${total.toLocaleString(uiLocale())}${t("common.shown_mid")}${offset + 1}–${offset + events.length}`;
    }
  }

  const en = lang() === "en";

  return (
    <>
      <h2 className="panel-title">{t("nav.logs")}</h2>
      <p className="hint">{t("logs.lead")}</p>
      <div className="toolbar routing-filters">
        <label className="filter-label">
          <span>{t("common.date")}</span>{" "}
          <input
            type="date"
            id="routing-date"
            value={date}
            onChange={(e) => onDate(e.target.value)}
          />
        </label>
        <input
          type="search"
          id="routing-search"
          value={search}
          placeholder={t("logs.search_ph")}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") flushSearch(search);
          }}
        />
        <RefreshButton
          id="refresh-routing"
          busy={refreshBusy}
          onClick={onRefresh}
        />
        <label className="toggle-inline">
          <input
            type="checkbox"
            className="ui-toggle"
            id="auto-refresh"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
          />
          <span className="toggle-ui" /> <span>{t("common.auto_5s")}</span>
        </label>
        <span className="legend" id="routing-legend">
          {(routing?.exits || []).map((ex) => (
            <span key={ex.id} className="legend-exit">
              <i
                className="dot"
                style={{
                  background:
                    (routing && exitColor(routing, ex.id)) ||
                    ex.color ||
                    "#94a3b8",
                }}
              />{" "}
              {ex.label}
            </span>
          ))}{" "}
          <span className="legend-exit">
            <i className="dot direct" /> Direct
          </span>
        </span>
      </div>
      <p id="routing-hint" className="hint">
        {hint}
      </p>
      <div className="table-scroll">
        <table className="routing-table" id="routing-table">
          <thead>
            <tr>
              <th>{en ? "Time (MSK)" : "Время (MSK)"}</th>
              <ColFilterTh
                label={t("common.client")}
                filterKey="client"
                facets={facets.client}
                selected={filters.client}
                onToggle={onToggle("client")}
                onAll={onAll("client")}
                onNone={() => setFilter("client", new Set())}
              />
              <ColFilterTh
                label={t("clients.ip")}
                filterKey="source_real"
                facets={sourceFacets}
                selected={filters.source_real}
                onToggle={onToggle("source_real")}
                onAll={onAll("source_real")}
                onNone={() => setFilter("source_real", new Set())}
              />
              <th>{en ? "Destination" : "Назначение"}</th>
              <th>DNS</th>
              <ColFilterTh
                label={t("common.type")}
                filterKey="type"
                facets={facets.type}
                selected={filters.type}
                onToggle={onToggle("type")}
                onAll={onAll("type")}
                onNone={() => setFilter("type", new Set())}
              />
              <ColFilterTh
                label={t("common.route")}
                filterKey="route"
                facets={facets.route}
                selected={filters.route}
                onToggle={onToggle("route")}
                onAll={onAll("route")}
                onNone={() => setFilter("route", new Set())}
              />
            </tr>
          </thead>
          <tbody id="routing-body">
            {events.length ? (
              events.map((e, i) => (
                <tr key={`${offset}-${i}`}>
                  <td>{e.time}</td>
                  <td>
                    {e.source_name ? (
                      <span className="client-name">{e.source_name}</span>
                    ) : (
                      muted
                    )}
                  </td>
                  <td>{sourceCell(e)}</td>
                  <td>
                    <code>{e.destination}</code>
                  </td>
                  <td>{dnsCell(e)}</td>
                  <td>
                    {e.traffic_type ? (
                      <span className="traffic-type">{e.traffic_type}</span>
                    ) : (
                      muted
                    )}
                  </td>
                  <td>
                    {routing ? (
                      <RouteBadge snapshot={routing} route={e.route || ""} />
                    ) : (
                      e.route || "—"
                    )}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={8} className="muted">
                  —
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="pager" id="routing-pager">
        <button
          type="button"
          id="routing-prev"
          disabled={offset <= 0}
          onClick={() =>
            apply({ offset: Math.max(0, offset - PAGE) }, { live: false })
          }
        >
          {t("common.prev")}
        </button>
        <span id="routing-page-info" className="hint">
          {total
            ? `${t("common.page")}${Math.floor(offset / limit) + 1}${t("common.of")}${pages}`
            : t("common.no_data")}
        </span>
        <button
          type="button"
          id="routing-next"
          disabled={offset + limit >= total}
          onClick={() => apply({ offset: offset + PAGE }, { live: false })}
        >
          {t("common.next")}
        </button>
      </div>
    </>
  );
}
