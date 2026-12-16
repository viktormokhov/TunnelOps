/** Таблица выходных нод на обзоре. */

import { formatHandshakeAge } from "../../format";
import { t } from "../../i18n";
import type { DashboardExit } from "./types";

function protoLabel(proto: string): string {
  const map: Record<string, string> = {
    awg: "AWG",
    amneziawg: "AWG",
    wireguard: "WG",
    "vless-reality": "VLESS",
  };
  return map[proto] || proto.toUpperCase();
}

function exitPort(ex: DashboardExit): string {
  if (ex.listen_port || ex.port) return String(ex.listen_port || ex.port);
  if (ex.endpoint && String(ex.endpoint).includes(":")) {
    const m = String(ex.endpoint).match(/:(\d+)$/);
    if (m) return m[1];
  }
  return "—";
}

function exitTransport(ex: DashboardExit): string {
  const raw = (ex.transport || ex.network || "").toString().toUpperCase();
  if (raw) return raw;
  const proto = String(ex.protocol || "awg").toLowerCase();
  if (
    proto === "vless-reality" ||
    proto === "vless" ||
    proto === "hysteria2" ||
    proto === "tuic"
  ) {
    return "TCP";
  }
  return "UDP";
}

type Props = {
  exits: DashboardExit[];
};

export function DashboardExitsTable({ exits }: Props) {
  return (
  <div className="dashboard-card dashboard-card-wide dashboard-card-compact">
      <h3 className="section-subtitle">{t("nav.exits")}</h3>
      <div className="table-scroll">
        <table className="routing-table dashboard-exits-table">
          <thead>
            <tr>
              <th>{t("common.node")}</th>
              <th>{t("common.type")}</th>
              <th>{t("common.port")}</th>
              <th>{t("common.transport")}</th>
              <th>{t("common.status")}</th>
              <th>{t("common.handshake")}</th>
              <th>{t("common.endpoint")}</th>
            </tr>
          </thead>
          {!exits.length ? (
            <tbody
              id="dashboard-exits-body"
              dangerouslySetInnerHTML={{ __html: t("s.f9d88d7d74") }}
            />
          ) : (
            <tbody id="dashboard-exits-body">
              {exits.map((ex) => {
                const rawHs = String(ex.latest_handshake || "").trim();
                const hs =
                  rawHs && rawHs.toLowerCase() !== "ok"
                    ? {
                        text: rawHs,
                        cls: ex.healthy ? "ok" : "stale",
                      }
                    : formatHandshakeAge(ex.handshake_age_sec);
                const endpoint = ex.endpoint || "—";
                const proto = String(ex.protocol || "awg").toLowerCase();
                const rowClass = ex.healthy ? "" : "is-down";
                return (
                  <tr key={ex.id} className={rowClass || undefined}>
                    <td data-label={t("common.node")}>
                      {ex.flag ? (
                        <img
                          className="exit-flag-round"
                          src={`https://flagcdn.com/w80/${String(ex.flag).toLowerCase()}.png`}
                          alt=""
                          width={18}
                          height={18}
                          loading="lazy"
                        />
                      ) : null}{" "}
                      <span className="exit-node-name">{ex.label}</span>{" "}
                      <code className="exit-node-iface">{ex.interface}</code>
                    </td>
                    <td data-label={t("common.type")}>
                      <span className="exit-proto-badge">
                        {protoLabel(proto)}
                      </span>
                    </td>
                    <td data-label={t("common.port")}>
                      <code>{exitPort(ex)}</code>
                    </td>
                    <td data-label={t("common.transport")}>
                      <code>{exitTransport(ex)}</code>
                    </td>
                    <td data-label={t("common.status")}>
                      {ex.healthy ? (
                        <span className="health-pill ok health-pill-sm">OK</span>
                      ) : (
                        <span className="health-pill bad health-pill-sm">
                          down
                        </span>
                      )}
                      {ex.unhealthy_routing ? (
                        <span
                          className="health-pill bad health-pill-sm"
                          title="Туннельный трафик: reject"
                        >
                          {" "}
                          fc
                        </span>
                      ) : null}
                    </td>
                    <td data-label={t("common.handshake")}>
                      <span className={`handshake-age ${hs.cls}`}>
                        {hs.text}
                      </span>
                    </td>
                    <td data-label={t("common.endpoint")}>
                      <code className="exit-node-endpoint">{endpoint}</code>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}