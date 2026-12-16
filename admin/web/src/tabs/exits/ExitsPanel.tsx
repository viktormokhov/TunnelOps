/** Панель выходных нод. */

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { ExitConnectionModal } from "../../modals/ExitConnectionModal";
import {
  exitColor,
  exitEndpointHost,
  exitEndpointPort,
  exitTransport,
  HostReachBadge,
  protoLabel,
  TunnelStatusBadge,
} from "../../routing/badges";
import { fetchRoutingSettings, putRoutingSettings } from "../../routing/save";
import { draftFromSnapshot } from "../../routing/state";
import type { ExitRow, RoutingSnapshot } from "../../routing/types";
import { useShell } from "../../shell/ShellContext";
import { FlagSelect } from "../../ui/FlagSelect";
import { confirmDialog } from "../../ui/confirmDialog";
import { normalizeFlagCode } from "../../modals/countryFlags";

type Props = {
  onOpenAdd: () => void;
  onOpenSpeedtest: () => void;
  onJobStarted: (jobId: string) => void;
};

export function ExitsPanel({ onOpenAdd, onOpenSpeedtest, onJobStarted }: Props) {
  const { routing, setRouting, showError } = useShell();
  const [draft, setDraft] = useState<RoutingSnapshot | null>(null);
  const [status, setStatus] = useState("");
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [connExit, setConnExit] = useState<ExitRow | null>(null);
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (!editingLabelId) return;
    labelInputRef.current?.focus();
    labelInputRef.current?.select();
  }, [editingLabelId]);

  useEffect(() => {
    if (routing) setDraft(draftFromSnapshot(routing));
  }, [routing]);

  const snapshot = draft || routing;
  const exits = snapshot?.exits || [];
  const def = snapshot?.default_exit || (exits[0]?.id ?? "");

  const persistDraft = useCallback(
    async (next: RoutingSnapshot) => {
      try {
        await putRoutingSettings(next);
        const loaded = await fetchRoutingSettings(false, routing);
        if (loaded) setRouting(loaded);
        setStatus(t("common.saved"));
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    },
    [routing, setRouting],
  );

  const schedulePersist = (key: string, delayMs = 350) => {
    clearTimeout(saveTimers.current[key]);
    saveTimers.current[key] = setTimeout(() => {
      const d = draftRef.current;
      if (d) persistDraft(d).catch(() => {});
    }, delayMs);
  };

  const onColorInput = (id: string, value: string, refreshUi: boolean) => {
    if (!snapshot) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const next = {
        ...prev,
        exit_colors: { ...(prev.exit_colors || {}), [id]: value },
        custom_exits: (prev.custom_exits || []).map((r) =>
          r.id === id ? { ...r, color: value } : r,
        ),
        exits: (prev.exits || []).map((r) =>
          r.id === id ? { ...r, color: value } : r,
        ),
      };
      draftRef.current = next;
      return next;
    });
    if (!refreshUi) return;
    schedulePersist(`color:${id}`);
  };

  const onFlagChange = (id: string, value: string) => {
    if (!snapshot) return;
    const code = normalizeFlagCode(value);
    setDraft((prev) => {
      if (!prev) return prev;
      const exit_flags = { ...(prev.exit_flags || {}) };
      if (code) exit_flags[id] = code;
      else delete exit_flags[id];
      const patch = (r: ExitRow) =>
        r.id === id ? { ...r, flag: code || undefined } : r;
      const next = {
        ...prev,
        exit_flags,
        custom_exits: (prev.custom_exits || []).map(patch),
        exits: (prev.exits || []).map(patch),
      };
      draftRef.current = next;
      return next;
    });
    schedulePersist(`flag:${id}`);
  };

  const onDefaultExit = (id: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...prev, default_exit: id };
      draftRef.current = next;
      return next;
    });
    schedulePersist("default", 200);
  };

  const onLabelChange = (id: string, value: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = {
        ...prev,
        custom_exits: (prev.custom_exits || []).map((r) =>
          r.id === id ? { ...r, label: value } : r,
        ),
        exits: (prev.exits || []).map((r) =>
          r.id === id ? { ...r, label: value } : r,
        ),
      };
      draftRef.current = next;
      return next;
    });
  };

  const finishLabelEdit = (id: string) => {
    setEditingLabelId(null);
    schedulePersist(`label:${id}`, 150);
  };

  const onDelete = async (id: string) => {
    if (!id) return;
    if (!(await confirmDialog(`${t("exit.delete_prefix")}${id}${t("exit.delete_suffix")}`, { danger: true }))) return;
    try {
      const res = (await api(`/api/exits/${encodeURIComponent(id)}/delete`, {
        method: "POST",
        body: "{}",
      })) as { job_id?: string } | null;
      if (res?.job_id) onJobStarted(res.job_id);
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    }
  };

  if (!snapshot) return null;

  return (
    <>
      <h2 className="panel-title">{t("nav.exits")}</h2>
      <p className="hint">{t("exits.lead")}</p>
      <div className="exit-servers-block">
        <h3>{t("exits.servers")}</h3>
        <div className="table-scroll">
          <table className="routing-table exit-servers-table">
            <thead>
              <tr>
                <th>{t("common.id")}</th>
                <th>{t("common.title")}</th>
                <th>{t("common.type")}</th>
                <th>{t("common.ip")}</th>
                <th>{t("common.port")}</th>
                <th>{t("exits.address")}</th>
                <th>{t("exit.internal_subnet")}</th>
                <th>{t("common.global")}</th>
                <th>{t("common.tunnel")}</th>
                <th>{t("exits.host")}</th>
                <th>{t("exit.node_flag")}</th>
                <th>{t("common.color")}</th>
                <th />
              </tr>
            </thead>
            <tbody id="exit-servers-body">
              {!exits.length ? (
                <tr>
                  <td colSpan={13} className="muted">
                    {t("s.87eb2d722b").replace(/<[^>]+>/g, "")}
                  </td>
                </tr>
              ) : (
                exits.map((ex: ExitRow) => {
                  const color = exitColor(snapshot, ex.id) || ex.color || "#94a3b8";
                  const flag = normalizeFlagCode(
                    (snapshot.exit_flags || {})[ex.id] || ex.flag || "",
                  );
                  const isDef = ex.id === def;
                  const proto = String(ex.protocol || "awg").toLowerCase();
                  const tunAddr = String(ex.tunnel?.address || "").trim();
                  const internalNet =
                    ex.route_internal && String(ex.internal_subnet || "").trim()
                      ? String(ex.internal_subnet).trim()
                      : "";
                  const transport = String(exitTransport(ex) || "").toUpperCase();
                  const port = String(exitEndpointPort(ex) || "").trim();
                  const portTransport =
                    transport && port ? `${transport}/${port}` : transport || port || "—";
                  return (
                    <tr
                      key={ex.id}
                      className={`exit-row${isDef ? " is-default-exit" : ""}`}
                      style={{ ["--exit-color" as string]: color }}
                    >
                      <td>
                        <code>{ex.id}</code>
                      </td>
                      <td className="exit-col-label">
                        {editingLabelId === ex.id ? (
                          <input
                            ref={labelInputRef}
                            type="text"
                            className="exit-label-input"
                            value={ex.label || ""}
                            aria-label={t("common.title")}
                            onChange={(e) => onLabelChange(ex.id, e.currentTarget.value)}
                            onBlur={() => finishLabelEdit(ex.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === "Escape") {
                                e.preventDefault();
                                finishLabelEdit(ex.id);
                              }
                            }}
                          />
                        ) : (
                          <span className="exit-label-view">
                            <span className="exit-label-text">{ex.label || ex.id}</span>
                            {!ex.builtin ? (
                              <button
                                type="button"
                                className="exit-label-edit-btn"
                                title={t("common.edit")}
                                aria-label={`${t("common.edit")}: ${ex.label || ex.id}`}
                                onClick={() => setEditingLabelId(ex.id)}
                              >
                                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                                  <path
                                    fill="currentColor"
                                    d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1.003 1.003 0 0 0 0-1.42l-2.34-2.34a1.003 1.003 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z"
                                  />
                                </svg>
                              </button>
                            ) : null}
                          </span>
                        )}
                      </td>
                      <td className="exit-col-type">
                        <span className="exit-proto-badge" data-proto={proto}>
                          {protoLabel(ex)}
                        </span>
                      </td>
                      <td className="exit-col-ip">
                        <code>{exitEndpointHost(ex)}</code>
                      </td>
                      <td className="exit-col-port">
                        <code>{portTransport}</code>
                      </td>
                      <td className="exit-col-tun-addr">
                        {tunAddr ? <code>{tunAddr}</code> : <span className="muted">—</span>}
                      </td>
                      <td className="exit-col-internal">
                        {internalNet ? (
                          <code title={t("exit.route_internal")}>{internalNet}</code>
                        ) : (
                          <span className="muted">{t("exit.internal_off")}</span>
                        )}
                      </td>
                      <td className="exit-col-global">
                        <label className="exit-default-switch" title={t("common.global")}>
                          <input
                            type="radio"
                            name="default-exit"
                            value={ex.id}
                            checked={isDef}
                            onChange={() => onDefaultExit(ex.id)}
                          />
                          <span className="exit-default-ui" />
                        </label>
                      </td>
                      <td>
                        <TunnelStatusBadge status={ex.tunnel_status} />
                      </td>
                      <td className="exit-col-host">
                        <HostReachBadge status={ex.tunnel_status} />
                      </td>
                      <td className="exit-col-flag">
                        <FlagSelect
                          value={flag}
                          onChange={(code) => onFlagChange(ex.id, code)}
                          className="exit-row-flag-select"
                          compact
                        />
                      </td>
                      <td className="exit-col-color">
                        <label
                          className="exit-color-picker exit-color-swatch-btn"
                          title={t("exit.node_color")}
                          style={{ ["--sw" as string]: color }}
                        >
                          <input
                            type="color"
                            className="exit-color-input"
                            data-id={ex.id}
                            value={color}
                            aria-label={`${t("exit.node_color")} ${ex.label || ex.id}`}
                            onInput={(e) =>
                              onColorInput(ex.id, e.currentTarget.value, false)
                            }
                            onChange={(e) =>
                              onColorInput(ex.id, e.currentTarget.value, true)
                            }
                          />
                        </label>
                      </td>
                      <td className="exit-row-actions">
                        <div className="exit-row-actions-inner">
                          <button
                            type="button"
                            className="exit-conn-btn"
                            title={t("exit.connection_title")}
                            aria-label={t("exit.connection_title")}
                            onClick={() => setConnExit(ex)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                              <path
                                fill="currentColor"
                                d="M12.65 10A5.99 5.99 0 007 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 005.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z"
                              />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="exit-row-remove"
                            data-id={ex.id}
                            title={t("common.delete")}
                            aria-label={t("common.delete")}
                            onClick={() => onDelete(ex.id)}
                          >
                            ×
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="exit-servers-toolbar">
          <div className="exit-servers-toolbar-actions">
            <button type="button" id="exit-add-open" className="primary" onClick={onOpenAdd}>
              {t("exits.add")}
            </button>
            <button type="button" id="exits-speedtest-open" onClick={onOpenSpeedtest}>
              {t("exits.speedtest")}
            </button>
          </div>
          <span id="routing-status" className="hint exit-servers-toolbar-status" role="status">
            {status}
          </span>
        </div>
      </div>
      <ExitConnectionModal
        open={!!connExit}
        exit={connExit}
        onClose={() => setConnExit(null)}
        onSaved={() => {
          setStatus(t("common.saved"));
          void fetchRoutingSettings(false, routing).then((loaded) => {
            if (loaded) setRouting(loaded);
          });
        }}
      />
    </>
  );
}