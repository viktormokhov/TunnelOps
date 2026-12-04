/** Таблица клиентов: тип, даты, иконка и тумблер статуса. */
import { formatHandshakeAge } from "../../format";
import { t, uiLocale } from "../../i18n";
import type { RoutingSnapshot } from "../../routing/types";
import { ColFilterTh } from "../../ui/ColFilterTh";
import { ClientFlags } from "./clientFlags";
import {
  buildFacets,
  clientMatchesFilters,
  type ColKey,
  type Filters,
  type ProtoCfg,
} from "./facets";
import { clientPolicyKey } from "./payload";
import type { ClientIcon, ClientRow, ClientsDraft, ClientsSnapshot } from "./types";

type Props = {
  snap: ClientsSnapshot;
  routing: RoutingSnapshot | null;
  draft: ClientsDraft;
  filters: Filters;
  cfg: (key: string) => ProtoCfg;
  onFilters: (next: Filters) => void;
  onToggle: (row: ClientRow, enabled: boolean) => void;
  onOpen: (row: ClientRow) => void;
};

function fullDateTime(unix: number | null | undefined): string {
  if (!unix) return t("time.none");
  return new Date(unix * 1000).toLocaleString(uiLocale());
}

function handshakeTitle(unix: number | null | undefined): string | undefined {
  if (!unix) return undefined;
  return `${t("common.handshake")}: ${new Date(unix * 1000).toLocaleString(uiLocale())}`;
}

function ClientIconGlyph({ icon }: { icon: ClientIcon | undefined }) {
  const kind = icon || "computer";
  if (kind === "server") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M4 4h16v6H4V4zm0 10h16v6H4v-6zm3 2a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 7 16zm0-10a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 7 6zm3 1h7v1.5h-7V7zm0 10h7v1.5h-7V17z" />
      </svg>
    );
  }
  if (kind === "router") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M5 9.5h14a3 3 0 0 1 3 3V16h-2v-1H4v1H2v-3.5a3 3 0 0 1 3-3ZM6.5 12a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm6-6h2.2A3.3 3.3 0 0 0 12 2.8 3.3 3.3 0 0 0 5.3 6h2.2a5.3 5.3 0 0 1 9 0Zm-3.5 0h-2A1.8 1.8 0 0 1 12 4.8c.4 0 .76.13 1.05.35.42.32.74.76.95 1.25Z" />
      </svg>
    );
  }
  if (kind === "phone") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M7 2.75h10A2.25 2.25 0 0 1 19.25 5v14A2.25 2.25 0 0 1 17 21.25H7A2.25 2.25 0 0 1 4.75 19V5A2.25 2.25 0 0 1 7 2.75Zm0 1.5A.75.75 0 0 0 6.25 5v14c0 .41.34.75.75.75h10c.41 0 .75-.34.75-.75V5a.75.75 0 0 0-.75-.75H7Zm4.25 13.5h1.5v.75h-1.5v-.75Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M4 5.25A2.25 2.25 0 0 1 6.25 3h11.5A2.25 2.25 0 0 1 20 5.25v8.5A2.25 2.25 0 0 1 17.75 16H13v2h3v1.5H8V18h3v-2H6.25A2.25 2.25 0 0 1 4 13.75v-8.5Zm2.25-.75a.75.75 0 0 0-.75.75v8.5c0 .41.34.75.75.75h11.5c.41 0 .75-.34.75-.75v-8.5a.75.75 0 0 0-.75-.75H6.25Z" />
    </svg>
  );
}

function RealIpCell({ row }: { row: ClientRow }) {
  if (row.real_ip) return <code className="source-ip">{row.real_ip}</code>;
  const age = row.handshake_age_sec;
  if (age == null) return <span className="muted">{t("time.none")}</span>;
  const hs = formatHandshakeAge(age);
  return (
    <span className="client-real-offline" title={handshakeTitle(row.latest_handshake_unix)}>
      <span className="muted">{t("time.none")}</span>{" "}
      <span className={`handshake-age ${hs.cls}`}>{hs.text}</span>
    </span>
  );
}

function TypePill({ row, cfg }: { row: ClientRow; cfg: Props["cfg"] }) {
  if (row.tunnel_type === "vless") {
    const c = cfg("vless_reality");
    const off = !c.enabled;
    return (
      <span
        className={`health-pill health-pill-sm tunnel-vless${off ? " is-off" : ""}`}
        title={`VLESS :${c.listen_port || "—"}${off ? " · off" : ""}`}
      >
        VLESS{off ? " · off" : ""}
      </span>
    );
  }
  if (row.tunnel_type === "wireguard") {
    return (
      <span
        className="health-pill health-pill-sm tunnel-wg"
        title={`WireGuard :${cfg("wireguard").listen_port || "—"}`}
      >
        WG
      </span>
    );
  }
  return (
    <span
      className="health-pill health-pill-sm tunnel-awg"
      title={`AmneziaWG :${cfg("amnezia").listen_port || "—"}`}
    >
      Amnezia
    </span>
  );
}

export function ClientTable({
  snap,
  routing,
  draft,
  filters,
  cfg,
  onFilters,
  onToggle,
  onOpen,
}: Props) {
  const all = snap.clients || [];
  const rows = all.filter((row) => clientMatchesFilters(row, filters));
  const label = !all.length
    ? t("clients.count_zero")
    : `${t("clients.count_open")}${rows.length === all.length ? all.length : `${rows.length}/${all.length}`})`;

  const col = (key: ColKey, text: string) => {
    const set = (next: Set<string>) => onFilters({ ...filters, [key]: next });
    return (
      <ColFilterTh
        label={text}
        filterKey={key}
        facets={buildFacets(all, key)}
        selected={filters[key]}
        onToggle={(value, checked) => {
          const next = new Set(filters[key]);
          if (checked) next.add(value);
          else next.delete(value);
          set(next);
        }}
        onAll={(facets) => set(new Set(facets.map((f) => f.value)))}
        onNone={() => set(new Set())}
      />
    );
  };

  return (
    <div className="table-scroll">
      <table
        className="routing-table domain-routes-table clients-table clients-table-compact"
        id="clients-table"
      >
        <thead>
          <tr id="clients-head-row">
            {col("amnezia", label)}
            <th>{t("common.type")}</th>
            <th>Last Handshake</th>
            {col("vpn_ip", "VPN IP")}
            {col("real_ip", t("clients.real_ip"))}
            <th>Last Modified</th>
            <th>{t("common.status")}</th>
          </tr>
        </thead>
        <tbody id="clients-body">
          {!rows.length ? (
            <tr>
              <td colSpan={7} className="muted">
                {t("common.no_data")}
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const isVless = row.tunnel_type === "vless";
              const key = clientPolicyKey(row);
              const enabled = key ? draft.enabled.get(key) !== false : true;
              const vlessOff = isVless && !cfg("vless_reality").enabled;
              const clickable = !!row.vpn_ip || (isVless && !!row.client_id);
              const cls = [
                "client-row-clickable",
                enabled ? "" : "is-disabled",
                vlessOff ? "is-proto-offline" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <tr
                  key={row.client_id || row.vpn_ip}
                  className={cls}
                  onClick={clickable ? () => onOpen(row) : undefined}
                >
                  <td data-label={t("common.client")}>
                    <span className="client-name-cell">
                      <span className="client-name-stack">
                        {row.amnezia_name ? (
                          <span className="client-name">{row.amnezia_name}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                        <ClientFlags
                          snap={snap}
                          routing={routing}
                          draft={draft}
                          policyKey={key}
                          isVless={isVless}
                        />
                      </span>
                      <span
                        className={`client-device-icon is-${row.client_icon || "computer"}`}
                        aria-hidden="true"
                      >
                        <ClientIconGlyph icon={row.client_icon} />
                      </span>
                    </span>
                  </td>
                  <td data-label={t("common.type")}>
                    <TypePill row={row} cfg={cfg} />
                  </td>
                  <td data-label="Last Handshake">
                    {vlessOff ? (
                      <span className="muted">{t("clients.proto_off")}</span>
                    ) : (
                      <span className={row.latest_handshake_unix ? "" : "muted"}>
                        {fullDateTime(row.latest_handshake_unix)}
                      </span>
                    )}
                  </td>
                  <td data-label="VPN IP">
                    <code className="client-vpn-ip">{row.vpn_ip || "—"}</code>
                  </td>
                  <td data-label={t("clients.real_ip")}>
                    <RealIpCell row={row} />
                  </td>
                  <td data-label="Last Modified">
                    <span className={row.updated_at_unix ? "" : "muted"}>
                      {fullDateTime(row.updated_at_unix)}
                    </span>
                  </td>
                  <td data-label={t("common.status")}>
                    {key ? (
                      <label
                        className="client-enabled-toggle"
                        title={enabled ? t("clients.is_on") : t("clients.is_off")}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          className="ui-toggle client-enabled-check"
                          checked={enabled}
                          onChange={(e) => onToggle(row, e.target.checked)}
                        />
                        <span className="toggle-ui" />
                      </label>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
