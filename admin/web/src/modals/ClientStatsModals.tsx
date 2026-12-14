/** Модалки статистики клиента: топ сайтов и внешние адреса. */

import { useCallback, useEffect, useState } from "react";

import { api } from "../api";
import { formatBytes } from "../format";
import { t } from "../i18n";
import { useShell } from "../shell/ShellContext";
import { confirmDialog } from "../ui/confirmDialog";
import { Modal } from "../ui/Modal";

const PERIODS = ["day", "week", "month"] as const;
type Period = (typeof PERIODS)[number];
const PAGE_SIZE = 20;

type SiteRow = { site: string; bytes?: number };
type DestRow = {
  address?: string;
  provider?: string;
  country?: string;
  country_code?: string;
  country_flag_url?: string;
  first_seen?: string;
  last_seen?: string;
};

type Props = {
  policyKey: string;
  name: string;
  onClose: () => void;
};

function useClearStats(policyKey: string, scope: "sites" | "dest", reload: () => Promise<void>) {
  const { showError } = useShell();
  const [hint, setHint] = useState("");
  const clear = async () => {
    const what = scope === "sites" ? t("clients.top_sites_lower") : t("clients.dest_lower");
    if (!(await confirmDialog(`${t("common.clear_sp")}${what}${t("clients.for_client")}${policyKey}?`))) {
      return;
    }
    try {
      const data = await api(`/api/clients/${encodeURIComponent(policyKey)}/clear-stats`, {
        method: "POST",
        body: JSON.stringify({ scope }),
      });
      if (!data) return;
      await reload();
      setHint(t("common.cleared"));
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    }
  };
  return { hint, setHint, clear };
}

export function ClientSitesModal({ policyKey, name: _name, onClose }: Props) {
  const { showError } = useShell();
  const [period, setPeriod] = useState<Period>("day");
  const [sites, setSites] = useState<SiteRow[] | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ period, vpn_ip: policyKey, limit: "10" });
    const data = (await api(`/api/clients/site-stats?${params}`)) as {
      clients?: { sites?: SiteRow[] }[];
    } | null;
    if (data) setSites(data.clients?.[0]?.sites || []);
  }, [period, policyKey]);

  useEffect(() => {
    setSites(null);
    load().catch((err) => showError(String(err instanceof Error ? err.message : err)));
  }, [load, showError]);

  const { hint, setHint, clear } = useClearStats(policyKey, "sites", load);
  const label = t(`period.${period}_lower`);
  const text =
    sites === null
      ? t("common.loading")
      : sites.length
        ? `${t("common.period")}${label}${t("s.e2c5e517b7")}`
        : `${t("common.no_data_for")}${label}`;

  return (
    <Modal
      id="sites-modal"
      title={t("clients.top_sites")}
      cardClass="modal-card-wide"
      onClose={onClose}
      footer={
        <>
          <span className="hint">{hint || text}</span>
          <button type="button" className="danger-btn" onClick={() => void clear()}>
            {t("clients.clear_sites")}
          </button>
        </>
      }
    >
      <div className="sites-period-tabs">
        {PERIODS.map((p) => (
          <button
            key={p}
            type="button"
            className={`period-tab${p === period ? " active" : ""}`}
            onClick={() => {
              setHint("");
              setPeriod(p);
            }}
          >
            {t(`common.${p}`)}
          </button>
        ))}
      </div>
      <table className="routing-table sites-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{t("common.site")}</th>
            <th>{t("nav.traffic")}</th>
          </tr>
        </thead>
        <tbody>
          {sites?.length ? (
            sites.map((row, idx) => (
              <tr key={row.site}>
                <td>{idx + 1}</td>
                <td>{row.site}</td>
                <td>{formatBytes(row.bytes || 0)}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={3} className="muted">
                {sites === null ? "…" : t("common.no_data")}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Modal>
  );
}

function CountryCell({ row }: { row: DestRow }) {
  const country = row.country || "—";
  const code = (row.country_code || "").trim().toLowerCase();
  const src =
    (row.country_flag_url || "").trim() ||
    (/^[a-z]{2}$/.test(code) ? `https://flagcdn.com/w20/${code}.png` : "");
  if (!src) return <>{country}</>;
  return (
    <span className="country-cell">
      <img className="country-flag" src={src} alt={country} width={20} height={15} loading="lazy" />{" "}
      {country}
    </span>
  );
}

export function ClientDestModal({ policyKey, name: _name, onClose }: Props) {
  const { showError } = useShell();
  const [rows, setRows] = useState<DestRow[] | null>(null);
  const [page, setPage] = useState(0);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ vpn_ip: policyKey, limit: "100" });
    const data = (await api(`/api/clients/dest-history?${params}`)) as {
      clients?: { addresses?: DestRow[]; destinations?: DestRow[] }[];
    } | null;
    if (!data) return;
    const client = data.clients?.[0];
    setRows(client?.addresses || client?.destinations || []);
    setPage(0);
  }, [policyKey]);

  useEffect(() => {
    load().catch((err) => showError(String(err instanceof Error ? err.message : err)));
  }, [load, showError]);

  const { hint, clear } = useClearStats(policyKey, "dest", load);
  const total = rows?.length || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = page * PAGE_SIZE;
  const slice = (rows || []).slice(start, start + PAGE_SIZE);
  const text =
    rows === null ? t("common.loading") : total ? t("clients.dest_history") : t("s.96d9b9d4df");

  return (
    <Modal
      id="dest-modal"
      title={t("clients.dest_title")}
      cardClass="modal-card-wide"
      onClose={onClose}
      footer={
        <>
          <span className="hint">{hint || text}</span>
          <button type="button" className="danger-btn" onClick={() => void clear()}>
            {t("clients.clear_dest")}
          </button>
        </>
      }
    >
      <table className="routing-table sites-table">
        <thead>
          <tr>
            <th>#</th>
            <th>IP</th>
            <th>{t("common.provider")}</th>
            <th>{t("common.country")}</th>
            <th>{t("clients.first_seen")}</th>
            <th>{t("clients.last_seen")}</th>
          </tr>
        </thead>
        <tbody>
          {slice.length ? (
            slice.map((row, idx) => (
              <tr key={`${row.address}-${start + idx}`}>
                <td>{start + idx + 1}</td>
                <td>
                  <code>{row.address || "—"}</code>
                </td>
                <td>{row.provider || "—"}</td>
                <td>
                  <CountryCell row={row} />
                </td>
                <td>{row.first_seen || "—"}</td>
                <td>{row.last_seen || "—"}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={6} className="muted">
                {rows === null ? "…" : t("common.no_data")}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {total > PAGE_SIZE ? (
        <div className="pager">
          <button type="button" disabled={page <= 0} onClick={() => setPage(page - 1)}>
            {t("common.prev")}
          </button>
          <span className="hint">{`${start + 1}–${start + slice.length}${t("common.of")}${total}`}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            {t("common.next")}
          </button>
        </div>
      ) : null}
    </Modal>
  );
}
