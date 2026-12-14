/** Сетка карточек состояния сервера. */

import { useEffect, useState, type ReactNode } from "react";

import { api } from "../../api";
import {
  containerDisplayName,
  formatBytes,
  formatUptime,
} from "../../format";
import { lang, t, uiLocale } from "../../i18n";
import { confirmDialog } from "../../ui/confirmDialog";
import { Modal } from "../../ui/Modal";
import type { SystemHealth } from "../overview/types";

type Props = {
  health: SystemHealth | null | undefined;
  onUpdated?: () => void;
};

type Changelog = {
  title: string;
  latest: string;
  notes: string;
  target?: string | null;
};

const UPDATABLE = new Set(["sing-box-router", "adguardhome", "tunnel-ops"]);
const STACK_TARGETS = new Set(["tunnel-ops", "python", "react"]);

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

type ExitHostContainer = {
  name: string;
  image: string;
  status: string;
  version?: string | null;
  latest_version?: string | null;
  update_available?: boolean | null;
};

type ExitHostHealth = {
  ok?: boolean;
  error?: string;
  cached?: boolean;
  os?: string | null;
  kernel?: string | null;
  uptime_sec?: number | null;
  apt_upgradable?: number;
  vpn_containers?: ExitHostContainer[];
  containers?: ExitHostContainer[];
  checked_at?: string;
};

export function SystemHealthGrid({ health, onUpdated }: Props) {
  const [changelog, setChangelog] = useState<Changelog | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState("");
  const [updateSteps, setUpdateSteps] = useState<
    { id: string; label: string; status: "pending" | "run" | "done" | "err" }[]
  >([]);
  const [exitHost, setExitHost] = useState<Record<string, ExitHostHealth | "loading" | "err">>({});

  const exits = health?.exits || [];

  const loadExitHost = (exitId: string, force = false) => {
    const cur = exitHost[exitId];
    if (!force && cur && cur !== "err" && cur !== "loading") return;
    setExitHost((prev) => ({ ...prev, [exitId]: "loading" }));
    const q = force ? "?force=1" : "";
    void api(`/api/exits/${encodeURIComponent(exitId)}/host-health${q}`)
      .then((res) => {
        setExitHost((prev) => ({
          ...prev,
          [exitId]: (res || { ok: false, error: "empty" }) as ExitHostHealth,
        }));
      })
      .catch((err) => {
        setExitHost((prev) => ({
          ...prev,
          [exitId]: {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      });
  };

  useEffect(() => {
    for (const ex of exits) {
      const id = String(ex.id || "").trim();
      if (id) loadExitHost(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per exit id set
  }, [exits.map((e) => e.id).join("|")]);

  if (!health) return null;

  const containers = health.containers || [];
  const disk = health.disk;
  const logs = health.logs || [];
  const ndpi = health.ndpi || null;
  const host = health.host || null;

  const formatCacheAge = (sec: number | null | undefined): string => {
    if (sec == null || sec < 0) return "—";
    if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m`;
    if (sec < 86400) return `${Math.round(sec / 3600)}h`;
    return `${Math.round(sec / 86400)}d`;
  };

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
    const canUpdate = UPDATABLE.has(c.name);
    const stackParts = Array.isArray(c.stack_updates) ? c.stack_updates : [];
    const verPill =
      stackParts.length > 0 ? (
        <>
          {stackParts.map((part) => {
            const partLatest = (part.latest || "").trim();
            if (!partLatest) return null;
            return (
              <button
                key={part.id}
                type="button"
                className="health-pill warn health-pill-sm health-ver-btn"
                onClick={() => {
                  setUpdateMsg("");
                  setUpdateSteps([]);
                  const seed = (part.notes || notes).trim();
                  setChangelog({
                    title: `${part.label || part.id}`,
                    latest: partLatest,
                    notes: seed || "…",
                    target: part.id,
                  });
                  // Подтянуть полный changelog (dashboard иногда отдаёт только «a → b»).
                  if (part.id === "python" || part.id === "react") {
                    void api(
                      `/api/system/changelog?target=${encodeURIComponent(part.id)}&version=${encodeURIComponent(partLatest)}`,
                    )
                      .then((res) => {
                        const full = String(
                          (res as { notes?: string } | null)?.notes || "",
                        ).trim();
                        if (!full) return;
                        setChangelog((prev) => {
                          if (!prev || prev.target !== part.id) return prev;
                          // seed уже «a → b\n\n…» — не дублировать заголовок
                          if (seed.includes(full.slice(0, 40))) {
                            return { ...prev, notes: full.length > seed.length ? full : seed };
                          }
                          const head = seed.split("\n\n")[0] || seed;
                          return {
                            ...prev,
                            notes: full.startsWith(head)
                              ? full
                              : `${head}\n\n${full}`,
                          };
                        });
                      })
                      .catch(() => {});
                  }
                }}
              >
                {part.label || part.id} {partLatest}
              </button>
            );
          })}
        </>
      ) : update === true && latest ? (
        <button
          type="button"
          className="health-pill warn health-pill-sm health-ver-btn"
          onClick={() => {
            setUpdateMsg("");
            setUpdateSteps([]);
            setChangelog({
              title: containerDisplayName(c.name),
              latest,
              notes,
              target: canUpdate ? c.name : null,
            });
          }}
        >
          {latest}
        </button>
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
    const exitId = String(ex.id || "").trim();
    const proto = String(ex.protocol || "").toLowerCase();
    const isVless = proto === "vless-reality" || proto.startsWith("vless");
    const hostState = exitId ? exitHost[exitId] : undefined;
    const hostOk = hostState && hostState !== "loading" && hostState !== "err" && hostState.ok !== false
      ? hostState
      : null;
    const hostErr =
      hostState && hostState !== "loading" && (hostState === "err" || hostState.ok === false)
        ? hostState
        : null;
    const loading = !hostState || hostState === "loading";
    const aptN = Number(hostOk?.apt_upgradable || 0);
    const dockers = (hostOk?.vpn_containers || hostOk?.containers || []).slice(0, 6);

    return (
      <div
        key={exitId || ex.interface || String(i)}
        className={`health-item health-${ok ? "ok" : "bad"} health-exit-card`}
      >
        <div className="health-item-top">
          <span className="health-item-title">
            {ex.label || ex.id || "exit"}
          </span>
          <span className="health-item-pills">
            {isVless ? (
              <span className="health-pill health-pill-sm">VLESS</span>
            ) : null}
            {exitId ? (
              <button
                type="button"
                className="health-exit-refresh-icon"
                title={t("common.refresh")}
                aria-label={t("common.refresh")}
                disabled={loading}
                onClick={() => loadExitHost(exitId, true)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path
                    fill="currentColor"
                    d="M17.65 6.35A7.95 7.95 0 0012 4V1L7 6l5 5V7c2.76 0 5 2.24 5 5a5 5 0 01-8.66 3.54l-1.42 1.42A7 7 0 1019 12c0-1.85-.72-3.53-1.35-5.65z"
                  />
                </svg>
              </button>
            ) : null}
          </span>
        </div>

        {loading ? (
          <p className="hint">{t("common.loading")}</p>
        ) : hostErr ? (
          <div className="health-exit-empty">
            <p className="hint health-exit-err">
              {typeof hostErr === "object" &&
              String(hostErr.error || "").includes("no secrets")
                ? t("health.exit_no_secrets")
                : typeof hostErr === "object" && hostErr.error
                  ? hostErr.error
                  : t("common.error")}
            </p>
            <p className="hint">{t("health.exit_secrets_hint")}</p>
          </div>
        ) : (
          <>
            <div className="health-exit-chips">
              {hostOk?.uptime_sec != null ? (
                <span className="health-pill health-pill-sm" title={t("health.uptime")}>
                  {formatUptime(hostOk.uptime_sec)}
                </span>
              ) : null}
              {hostOk?.os ? (
                <span className="health-pill health-pill-sm" title={hostOk.kernel || ""}>
                  {hostOk.os}
                </span>
              ) : null}
              {hostOk?.kernel ? (
                <span className="health-pill health-pill-sm" title="kernel">
                  {hostOk.kernel}
                </span>
              ) : null}
              {aptN > 0 ? (
                <span
                  className="health-pill health-pill-sm warn"
                  title={hostOk?.cached ? "cache" : undefined}
                >
                  {`apt · ${aptN}`}
                </span>
              ) : null}
            </div>
            <ul className="health-exit-dockers">
              {dockers.map((c) => {
                const up = /up/i.test(String(c.status || ""));
                const update = c.update_available === true && c.latest_version;
                const statusShort = String(c.status || "—").replace(/^Up\s+/i, "");
                return (
                  <li key={`${c.name}-${c.image}`}>
                    <div className="health-exit-docker-top">
                      <strong title={c.name}>{c.name}</strong>
                      <span className="health-item-pills">
                        {update ? (
                          <span
                            className="health-pill warn health-pill-sm"
                            title={`${c.version || "?"} → ${c.latest_version}`}
                          >
                            {t("health.update")}
                          </span>
                        ) : null}
                        <span
                          className={`health-pill health-pill-sm health-exit-docker-status ${up ? "ok" : "bad"}`}
                          title={c.status || ""}
                        >
                          {up ? `Up ${statusShort}` : c.status || "—"}
                        </span>
                      </span>
                    </div>
                    <code className="health-item-code">{c.image}</code>
                  </li>
                );
              })}
            </ul>
          </>
        )}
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

  let hostOsCard: ReactNode = null;
  let aptCard: ReactNode = null;
  if (host) {
    const reboot = !!host.reboot_required;
    const hostTone = host.ok === false ? "bad" : reboot ? "warn" : "ok";
    hostOsCard = (
      <div className={`health-item health-${hostTone}`}>
        <div className="health-item-top">
          <span className="health-item-title">{t("health.host")}</span>
          {reboot ? (
            <span className="health-pill warn health-pill-sm">
              {t("health.reboot_required")}
            </span>
          ) : null}
        </div>
        <div className="health-item-meta">
          {host.os ? <div>{host.os}</div> : null}
          {host.kernel ? (
            <div>
              {t("health.kernel")} {host.kernel}
            </div>
          ) : null}
          {host.uptime_sec != null ? (
            <div>
              {t("health.uptime")} {formatUptime(host.uptime_sec)}
            </div>
          ) : null}
          {host.error ? <div>{host.error}</div> : null}
        </div>
      </div>
    );

    const upgradable = Number(host.upgradable || 0);
    const cacheAge = host.apt_cache_age_sec;
    const cacheStale = cacheAge != null && cacheAge > 2 * 86400;
    const aptTone =
      host.ok === false
        ? "bad"
        : upgradable > 0 || cacheStale
          ? "warn"
          : "ok";
    const pkgs = (host.packages || []).slice(0, 8);
    aptCard = (
      <div className={`health-item health-${aptTone}`}>
        <div className="health-item-top">
          <span className="health-item-title">{t("health.apt")}</span>
          {upgradable > 0 ? (
            <span className="health-pill warn health-pill-sm">
              {`${upgradable} ${t("health.apt_updates")}`}
            </span>
          ) : null}
        </div>
        <div className="health-item-meta">
          <div>
            {cacheStale ? t("health.apt_cache_stale") : t("health.apt_cache")}{" "}
            {formatCacheAge(cacheAge)}
          </div>
          {pkgs.length ? <div>{pkgs.join(", ")}</div> : null}
        </div>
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
        <div className="health-section-title">{t("health.host")}</div>
        <div className="health-section-grid">
          {hostOsCard}
          {aptCard}
          {ndpiCard}
          {!hostOsCard && !aptCard && !ndpiCard ? (
            <p className="hint">
              {lang() === "en" ? "No data" : "Нет данных"}
            </p>
          ) : null}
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
      {changelog ? (
        <Modal
          id="health-changelog-modal"
          title={changelog.title}
          meta={`${t("health.available")} ${changelog.latest}`}
          cardClass="health-changelog-card"
          onClose={() => {
            if (updating) return;
            setChangelog(null);
            setUpdateMsg("");
            setUpdateSteps([]);
          }}
          footer={
            changelog.target ? (
              <div className="health-update-footer">
                {updateMsg ? (
                  <span className="hint" role="status">
                    {updateMsg}
                  </span>
                ) : null}
                <button
                  type="button"
                  className={`primary${updating ? " is-saving" : ""}`}
                  disabled={updating}
                  onClick={async () => {
                    if (
                      !(await confirmDialog(
                        `${t("health.update_confirm")} ${changelog.latest}?`,
                      ))
                    ) {
                      return;
                    }
                    const steps = [
                      { id: "pull", label: t("health.step_pull"), status: "run" as const },
                      { id: "apply", label: t("health.step_apply"), status: "pending" as const },
                      { id: "done", label: t("health.step_done"), status: "pending" as const },
                    ];
                    setUpdateSteps(steps);
                    setUpdating(true);
                    setUpdateMsg("");
                    const mark = (
                      id: string,
                      status: "pending" | "run" | "done" | "err",
                    ) =>
                      setUpdateSteps((prev) =>
                        prev.map((s) => (s.id === id ? { ...s, status } : s)),
                      );
                    const isStack = STACK_TARGETS.has(
                      String(changelog.target || ""),
                    );
                    const versionArg = isStack
                      ? `${changelog.title} ${changelog.latest}`.trim()
                      : changelog.latest;
                    try {
                      await api("/api/system/update", {
                        method: "POST",
                        body: JSON.stringify({
                          target: changelog.target,
                          version: versionArg,
                          phase: "pull",
                        }),
                      });
                      mark("pull", "done");
                      mark("apply", "run");
                      try {
                        await api("/api/system/update", {
                          method: "POST",
                          body: JSON.stringify({
                            target: changelog.target,
                            version: versionArg,
                            phase: "apply",
                          }),
                        });
                      } catch (err) {
                        // tunnel-ops recreate kills the API mid-flight — expected.
                        if (!isStack) throw err;
                      }
                      mark("apply", "done");
                      mark("done", "done");
                      setUpdateMsg(t("health.updated"));
                      if (isStack) {
                        window.setTimeout(() => {
                          onUpdated?.();
                          setChangelog(null);
                          setUpdateMsg("");
                          setUpdateSteps([]);
                        }, 8000);
                      } else {
                        onUpdated?.();
                        setTimeout(() => {
                          setChangelog(null);
                          setUpdateMsg("");
                          setUpdateSteps([]);
                        }, 900);
                      }
                    } catch (err) {
                      setUpdateSteps((prev) =>
                        prev.map((s) =>
                          s.status === "run" ? { ...s, status: "err" } : s,
                        ),
                      );
                      setUpdateMsg(
                        String(err instanceof Error ? err.message : err),
                      );
                    } finally {
                      setUpdating(false);
                    }
                  }}
                >
                  {changelog.target === "python"
                    ? t("health.update_python")
                    : changelog.target === "react"
                      ? t("health.update_react")
                      : t("health.update")}
                </button>
              </div>
            ) : undefined
          }
        >
          <pre className="health-changelog-notes">
            {changelog.notes || "—"}
          </pre>
          {updateSteps.length ? (
            <ol className="health-update-steps" aria-live="polite">
              {updateSteps.map((s) => (
                <li key={s.id} data-status={s.status}>
                  {s.label}
                </li>
              ))}
            </ol>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
