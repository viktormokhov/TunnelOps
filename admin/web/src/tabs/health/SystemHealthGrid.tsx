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
    const status = ok ? "running" : c.status || "down";
    const version = (c.version || "").trim();
    const latest = (c.latest_version || "").trim();
    const update = c.update_available;
    const metaParts: string[] = [];
    if (version) metaParts.push(version);
    if (ok) metaParts.push(`uptime ${formatUptime(c.uptime_sec)}`);
    else if (c.status === "missing") metaParts.push(t("apply.container_down"));
    else metaParts.push(String(c.status || "down"));

    let verPill: ReactNode = null;
    if (update === true && latest) {
      verPill = (
        <span
          className="health-pill warn health-pill-sm"
          title={`${t("s.0e4ef76766").replace(/<[^>]+>/g, "")} ${latest}`}
        >
          {latest}
        </span>
      );
    } else if (update === false && version) {
      verPill = (
        <span
          dangerouslySetInnerHTML={{ __html: t("s.c07af7823b") }}
        />
      );
    } else if (latest && version) {
      verPill = (
        <span className="health-pill health-pill-sm" title={`latest ${latest}`}>
          latest {latest}
        </span>
      );
    }

    return (
      <div key={c.name} className={`health-item health-${tone}`}>
        <div className="health-item-top">
          <span className="health-item-title">
            {containerDisplayName(c.name)}
          </span>
          <span className={`health-pill ${tone} health-pill-sm`}>{status}</span>
        </div>
        <div className="health-item-meta">{metaParts.join(" · ")}</div>
        {verPill ? <div className="health-item-ver">{verPill}</div> : null}
        <code className="health-item-code">{c.name}</code>
      </div>
    );
  });

  const exitCards = exits.map((ex, i) => {
    const ok = !!ex.healthy;
    const hs = formatHandshakeAge(ex.handshake_age_sec);
    return (
      <div
        key={ex.id || ex.interface || String(i)}
        className={`health-item health-${ok ? "ok" : "bad"}`}
      >
        <div className="health-item-top">
          <span className="health-item-title">
            {ex.label || ex.id || "exit"}
          </span>
          <span className={`health-pill ${ok ? "ok" : "bad"} health-pill-sm`}>
            {ok ? "OK" : "down"}
          </span>
        </div>
        <div className="health-item-meta">handshake {hs.text}</div>
        <code className="health-item-code">{ex.interface || "—"}</code>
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
    const status = ndpi.status || (ndpi.loaded ? "loaded" : "missing");
    const version = (ndpi.version || "").trim();
    const latest = (ndpi.latest_version || "").trim();
    const update = ndpi.update_available;
    const metaParts: string[] = [];
    if (version) metaParts.push(version);
    if (ndpi.kernel) {
      metaParts.push(
        `kernel ${ndpi.kernel}${ndpi.kernel_ok === false ? " ≠ module" : ""}`,
      );
    }
    if (ndpi.protocols) metaParts.push(`${ndpi.protocols} proto`);

    let verPill: ReactNode = null;
    if (update === true && latest) {
      verPill = (
        <span
          className="health-pill warn health-pill-sm"
          dangerouslySetInnerHTML={{ __html: t("s.05b8cea988") }}
        />
      );
    } else if (update === false && version) {
      verPill = (
        <span dangerouslySetInnerHTML={{ __html: t("s.c07af7823b") }} />
      );
    } else if (latest && version) {
      verPill = (
        <span
          className="health-pill health-pill-sm"
          title={`upstream ${latest}`}
        >
          upstream {latest}
        </span>
      );
    }

    ndpiCard = (
      <div className={`health-item health-${tone}`}>
        <div className="health-item-top">
          <span className="health-item-title">nDPI</span>
          <span className={`health-pill ${tone} health-pill-sm`}>{status}</span>
        </div>
        <div className="health-item-meta">
          {metaParts.join(" · ") || t("s.cd658201bc")}
        </div>
        {verPill ? <div className="health-item-ver">{verPill}</div> : null}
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