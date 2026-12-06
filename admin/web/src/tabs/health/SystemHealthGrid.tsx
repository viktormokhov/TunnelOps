/** Сетка карточек состояния сервера. */

import type { ReactNode } from "react";

import {
  containerDisplayName,
  formatBytes,
  formatHandshakeAge,
  formatUptime,
} from "../../format";
import { lang, t, uiLocale } from "../../i18n";
import type { SystemHealth } from "../overview/types";

type Props = {
  health: SystemHealth | null | undefined;
};

type AccessLine = { key: string; text: string };

function accessLines(
  access: { label?: string; value: string }[],
): AccessLine[] {
  const ports: string[] = [];
  const dns: string[] = [];
  const other: AccessLine[] = [];
  for (const row of access) {
    const label = (row.label || "").trim();
    const value = row.value.trim();
    if (!value) continue;
    if (label === "awg" || label === "vless") {
      ports.push(`${label}: ${value}`);
    } else if (label === "dns") {
      dns.push(value);
    } else {
      other.push({
        key: `${label}:${value}`,
        text: label ? `${label}: ${value}` : value,
      });
    }
  }
  const lines: AccessLine[] = [];
  if (ports.length) {
    lines.push({ key: "ports", text: ports.join(" | ") });
  }
  if (dns.length) {
    lines.push({ key: "dns", text: `dns: ${dns.join(" | ")}` });
  }
  return [...lines, ...other];
}

export function SystemHealthGrid({ health }: Props) {
  if (!health) {
    return <p className="hint">{t("health.no_server")}</p>;
  }

  const containers = health.containers || [];
  const disk = health.disk;
  const logs = health.logs || [];
  const exits = health.exits || [];
  const ndpi = health.ndpi || null;

  const containerCards = containers.map((c) => {
    const ok = !!c.running;
    const tone = ok ? "ok" : "bad";
    const version = (c.version || "").trim();
    const latest = (c.latest_version || "").trim();
    const update = c.update_available;
    const role =
      c.name === "vpn-core"
        ? t("health.vpn_core_role")
        : c.name === "vless-tcp-map"
          ? t("health.vless_map_role")
          : null;
    const statusText = ok
      ? null
      : c.status === "missing"
        ? t("apply.container_down")
        : String(c.status || "down");

    const access = (c.access || []).filter((row) => row?.value);
    const ips = (c.ips || []).filter(Boolean);
    const ports = (c.ports || []).filter(Boolean);
    const showPorts = ports.slice(0, 8);
    const morePorts = ports.length - showPorts.length;

    const notes = (c.latest_notes || "").trim();
    const tipLines = [`${t("health.available")} ${latest}`];
    if (notes) tipLines.push("", `${t("health.whats_new")}:`, notes);
    const verPill =
      update === true && latest ? (
        <span className="health-pill warn health-pill-sm health-ver-tip">
          {latest}
          <span className="health-ver-tip-popup" role="tooltip">
            {tipLines.join("\n")}
          </span>
        </span>
      ) : null;
    const viaChip = c.shared_netns ? (
      <span className="health-net-chip health-net-chip-muted">
        via {c.shared_netns}
      </span>
    ) : null;

    return (
      <div key={c.name} className={`health-item health-${tone}`}>
        <div className="health-item-top">
          <span className="health-item-title">
            {containerDisplayName(c.name)}
          </span>
          {viaChip || verPill ? (
            <span className="health-item-pills">
              {viaChip}
              {verPill}
            </span>
          ) : null}
        </div>
        <div className="health-item-meta">
          {role ? <div>{role}</div> : null}
          {version ? (
            <div>
              {t("health.version")} {version}
            </div>
          ) : null}
          {ok ? (
            <div>
              {t("health.uptime")} {formatUptime(c.uptime_sec)}
            </div>
          ) : statusText ? (
            <div>{statusText}</div>
          ) : null}
        </div>
        {access.length ? (
          <div className="health-item-access">
            {accessLines(access).map((line) => (
              <div key={line.key} className="health-access-row">
                {line.text}
              </div>
            ))}
          </div>
        ) : null}
        {!access.length && ips.length ? (
          <div className="health-item-net">
            {ips.map((ip) => (
              <span key={ip} className="health-net-chip health-net-chip-ip">
                {ip}
              </span>
            ))}
          </div>
        ) : null}
        {!access.length && showPorts.length ? (
          <div className="health-item-ports" title={ports.join(" · ")}>
            {showPorts.map((p) => (
              <span key={p} className="health-port-chip">
                {p}
              </span>
            ))}
            {morePorts > 0 ? (
              <span className="health-port-chip health-port-chip-more">
                +{morePorts}
              </span>
            ) : null}
          </div>
        ) : null}
        <code className="health-item-code">
          {t("health.container_name")} {c.name}
        </code>
      </div>
    );
  });

  const exitCards = exits.map((ex, i) => {
    const ok = !!ex.healthy;
    const proto = String(ex.protocol || "").toLowerCase();
    const isVless = proto === "vless-reality" || proto.startsWith("vless");
    const hs = formatHandshakeAge(ex.handshake_age_sec);
    const meta = isVless
      ? ["VLESS", ex.transport || "tcp", ex.endpoint || null]
          .filter(Boolean)
          .join(" · ")
      : `handshake ${hs.text}`;
    const code = isVless
      ? ex.outbound || ex.endpoint || ex.id || "—"
      : ex.interface || "—";
    return (
      <div
        key={ex.id || ex.interface || String(i)}
        className={`health-item health-${ok ? "ok" : "bad"}`}
      >
        <div className="health-item-top">
          <span className="health-item-title">
            {ex.label || ex.id || "exit"}
          </span>
        </div>
        <div className="health-item-meta">{meta}</div>
        <code className="health-item-code">{code}</code>
      </div>
    );
  });

  let diskCard: ReactNode = null;
  if (disk) {
    const warn = Number(disk.used_percent) >= 85;
    diskCard = (
      <div
        className={`health-item health-${warn ? "warn" : "ok"} health-item-wide`}
      >
        <div className="health-item-top">
          <span className="health-item-title">Диск</span>
          <span
            className={`health-pill ${warn ? "warn" : "ok"} health-pill-sm`}
          >
            {String(disk.used_percent)}%
          </span>
        </div>
        <div className="health-meter" aria-hidden>
          <span
            style={{
              width: `${Math.min(100, Number(disk.used_percent) || 0)}%`,
            }}
          />
        </div>
        <div className="health-item-meta">
          {formatBytes(disk.used_bytes)} / {formatBytes(disk.total_bytes)}
          {t("common.free_mid")}
          {formatBytes(disk.free_bytes)}
        </div>
      </div>
    );
  }

  let logsCard: ReactNode = null;
  if (logs.length) {
    const top = logs.slice(0, 8).map((row) => {
      const mtime = row.mtime
        ? new Date(row.mtime).toLocaleString(uiLocale())
        : "";
      return (
        <li key={row.name}>
          <span className="health-log-name" title={row.path || row.name}>
            {row.name}
          </span>
          <span className="health-log-meta">
            {mtime ? `${mtime} · ` : ""}
            <strong>{formatBytes(row.size_bytes)}</strong>
          </span>
        </li>
      );
    });
    logsCard = (
      <div className="health-item health-neutral health-item-wide">
        <div className="health-item-top">
          <span className="health-item-title">Логи и данные</span>
          <span className="health-pill health-pill-sm">{logs.length}</span>
        </div>
        <ul className="health-log-list">{top}</ul>
      </div>
    );
  }

  let ndpiCard: ReactNode = null;
  if (ndpi) {
    const ok = !!ndpi.running || (!!ndpi.loaded && ndpi.kernel_ok !== false);
    const tone =
      ok ? "ok" : ndpi.status === "mismatch" ? "warn" : "bad";
    const version = (ndpi.version || "").trim();
    const latest = (ndpi.latest_version || "").trim();
    const update = ndpi.update_available;
    const metaParts: string[] = [];
    if (version) metaParts.push(`${t("health.version")} ${version}`);
    if (ndpi.kernel) {
      metaParts.push(
        `kernel ${ndpi.kernel}${ndpi.kernel_ok === false ? " ≠ module" : ""}`,
      );
    }
    if (ndpi.protocols) metaParts.push(`${ndpi.protocols} proto`);

    const verPill =
      update === true && latest ? (
        <span
          className="health-pill warn health-pill-sm"
          title={`update → ${latest}`}
        >
          {latest}
        </span>
      ) : null;

    ndpiCard = (
      <div className={`health-item health-${tone}`}>
        <div className="health-item-top">
          <span className="health-item-title">nDPI</span>
          {verPill ? (
            <span className="health-item-pills">{verPill}</span>
          ) : null}
        </div>
        <div className="health-item-meta">
          {metaParts.join(" · ") || t("s.cd658201bc")}
        </div>
        <code className="health-item-code">
          {ndpi.module_path || ndpi.name || "xt_ndpi"}
        </code>
      </div>
    );
  }

  return (
    <>
      <div className="health-section">
        <div className="health-section-title">Контейнеры</div>
        <div className="health-section-grid">
          {containerCards.length ? (
            containerCards
          ) : (
            <p className="hint">
              {lang() === "en" ? "No data" : "Нет данных"}
            </p>
          )}
        </div>
      </div>
      <div className="health-section">
        <div className="health-section-title">Host</div>
        <div className="health-section-grid">
          {ndpiCard || (
            <p className="hint">
              {lang() === "en" ? "nDPI: no data" : "nDPI: нет данных"}
            </p>
          )}
        </div>
      </div>
      <div className="health-section">
        <div className="health-section-title">Exit-туннели</div>
        <div className="health-section-grid">
          {exitCards.length ? (
            exitCards
          ) : (
            <p className="hint">{lang() === "en" ? "No exit" : "Нет exit"}</p>
          )}
        </div>
      </div>
      <div className="health-section">
        <div className="health-section-title">Ресурсы</div>
        <div className="health-section-grid">
          {diskCard}
          {logsCard}
        </div>
      </div>
    </>
  );
}
