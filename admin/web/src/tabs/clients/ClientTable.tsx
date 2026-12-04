/** Таблица клиентов: тип, даты, устройство, онлайн и тумблер статуса. */
import { formatHandshakeAge } from "../../format";
import { t, uiLocale } from "../../i18n";
import type { RoutingSnapshot } from "../../routing/types";
import { ColFilterTh } from "../../ui/ColFilterTh";
import { ClientFlags } from "./clientFlags";
import { ClientIconGlyph } from "./clientIcons";
import {
  buildFacets,
  clientMatchesFilters,
  type ColKey,
  type Filters,
  type ProtoCfg,
} from "./facets";
import { clientPolicyKey } from "./payload";
import type { ClientRow, ClientsDraft, ClientsSnapshot } from "./types";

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

function isClientOnline(row: ClientRow, enabled: boolean): boolean {
  if (!enabled) return false;
  const age = row.handshake_age_sec;
  if (age == null || age === undefined) return false;
  return age < 300;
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

function OnlinePill({ online }: { online: boolean }) {
  return (
    <span className={`client-online-pill${online ? " is-online" : " is-offline"}`}>
      <span className="client-online-dot" aria-hidden="true" />
      {online ? t("clients.connected") : t("clients.offline")}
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
            <th>{t("clients.device")}</th>
            <th>{t("common.type")}</th>
            <th>Last Handshake</th>
            {col("vpn_ip", "VPN IP")}
            {col("real_ip", t("clients.real_ip"))}
            <th>Last Modified</th>
            <th>{t("clients.online")}</th>
            <th>{t("common.status")}</th>
          </tr>
        </thead>
        <tbody id="clients-body">
          {!rows.length ? (
            <tr>
              <td colSpan={9} className="muted">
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
              const online = isClientOnline(row, enabled);
              const icon = (key && draft.icons.get(key)) || row.client_icon || "computer";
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
                  </td>
                  <td data-label={t("clients.device")} className="client-device-col">
                    <span
                      className={`client-device-icon is-${icon}`}
                      aria-hidden="true"
                      title={t("clients.device")}
                    >
                      <ClientIconGlyph icon={icon} />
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
                  <td data-label={t("clients.online")}>
                    <OnlinePill online={online} />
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
