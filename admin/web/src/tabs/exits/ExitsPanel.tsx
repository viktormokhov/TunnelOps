/** Панель выходных нод. */

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import {
  exitColor,
  exitEndpointHost,
  exitEndpointPort,
  exitTransport,
  protoLabel,
  TunnelStatusBadge,
} from "../../routing/badges";
import { fetchRoutingSettings, putRoutingSettings } from "../../routing/save";
import { draftFromSnapshot, rebuildRoutingExitsFromState } from "../../routing/state";
import type { ExitRow, RoutingSnapshot } from "../../routing/types";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";

type Props = {
  onOpenAdd: () => void;
  onOpenSpeedtest: () => void;
  onJobStarted: (jobId: string) => void;
};

const RESCUE_EMPTY = {
  id: "",
  label: "",
  endpoint: "",
  peer_public_key: "",
  private_key: "",
  address: "",
  hint: "",
};

export function ExitsPanel({ onOpenAdd, onOpenSpeedtest, onJobStarted }: Props) {
  const { routing, setRouting, showError } = useShell();
  const [rescueForm, setRescueForm] = useState(RESCUE_EMPTY);
  const [draft, setDraft] = useState<RoutingSnapshot | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const colorTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (routing) setDraft(draftFromSnapshot(routing));
  }, [routing]);

  const snapshot = draft || routing;
  const exits = snapshot?.exits || [];
  const def = snapshot?.default_exit || (exits[0]?.id ?? "");

  const persistColor = useCallback(
    async (next: RoutingSnapshot) => {
      try {
        setStatus(t("common.applying"));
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

  const onColorInput = (id: string, value: string, refreshUi: boolean) => {
    if (!snapshot) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const exit_colors = { ...(prev.exit_colors || {}), [id]: value };
      const custom_exits = (prev.custom_exits || []).map((r) =>
        r.id === id ? { ...r, color: value } : r,
      );
      const exitsNext = (prev.exits || []).map((r) =>
        r.id === id ? { ...r, color: value } : r,
      );
      return { ...prev, exit_colors, custom_exits, exits: exitsNext };
    });
    if (!refreshUi) return;
    clearTimeout(colorTimers.current[id]);
    colorTimers.current[id] = setTimeout(() => {
      const d = draftRef.current;
      if (d) persistColor(d).catch(() => {});
    }, 350);
  };

  const onDefaultExit = (id: string) => {
    setDraft((prev) => (prev ? { ...prev, default_exit: id } : prev));
  };

  const onSave = async () => {
    if (!draft) return;
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.applying"));
      try {
        const data = await putRoutingSettings(draft);
        const loaded = await fetchRoutingSettings(false, routing);
        if (loaded) setRouting(loaded);
        setStatus((data?.steps || []).join("; ") || t("common.saved"));
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  };

  const setRescue = (patch: Partial<typeof RESCUE_EMPTY>) =>
    setRescueForm((f) => ({ ...f, ...patch }));

  const onGenKey = async () => {
    setRescue({ hint: t("common.generating") });
    try {
      const data = (await api("/api/routing/tunnels/generate-key", {
        method: "POST",
        body: "{}",
      })) as { private_key?: string; public_key?: string } | null;
      if (!data) return;
      setRescue({
        private_key: data.private_key || "",
        hint: data.public_key ? `Public key (enter_node): ${data.public_key}` : "",
      });
    } catch (err) {
      setRescue({ hint: String(err instanceof Error ? err.message : err) });
    }
  };

  const onAddManual = () => {
    const f = rescueForm;
    const id = f.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const outbound = `exit-${id}`;
    if (!id || !/^exit-[a-z0-9_-]+$/.test(outbound)) {
      showError(t("exit.need_outbound"));
      return;
    }
    const endpoint = f.endpoint.trim();
    const peer = f.peer_public_key.trim();
    const priv = f.private_key.trim();
    const address = f.address.trim();
    const row: ExitRow = {
      id,
      label: f.label.trim() || id,
      outbound,
      interface: `awg-exit-${id}`,
      protocol: "awg",
    };
    if (endpoint || peer || priv) {
      row.tunnel = { endpoint, peer_public_key: peer };
      if (priv) row.tunnel.private_key = priv;
      if (address) row.tunnel.address = address;
    }
    setDraft((prev) => {
      if (!prev) return prev;
      const custom_exits = [...(prev.custom_exits || []).filter((r) => r.id !== id), row].sort(
        (a, b) => a.id.localeCompare(b.id),
      );
      return rebuildRoutingExitsFromState({ ...prev, custom_exits });
    });
    setRescueForm(RESCUE_EMPTY);
    setStatus(t("exits.added_unsaved"));
  };

  const onDelete = async (id: string) => {
    if (!id) return;
    if (!confirm(`${t("exit.delete_prefix")}${id}${t("exit.delete_suffix")}`)) return;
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
                <th>{t("common.transport")}</th>
                <th>{t("common.global")}</th>
                <th>{t("common.tunnel")}</th>
                <th>{t("common.color")}</th>
                <th />
              </tr>
            </thead>
            <tbody id="exit-servers-body">
              {!exits.length ? (
                <tr>
                  <td colSpan={10} className="muted">
                    {t("s.87eb2d722b").replace(/<[^>]+>/g, "")}
                  </td>
                </tr>
              ) : (
                exits.map((ex: ExitRow) => {
                  const color = exitColor(snapshot, ex.id) || ex.color || "#94a3b8";
                  const isDef = ex.id === def;
                  const proto = String(ex.protocol || "awg").toLowerCase();
                  return (
                    <tr
                      key={ex.id}
                      className={`exit-row${isDef ? " is-default-exit" : ""}`}
                      style={{ ["--exit-color" as string]: color }}
                    >
                      <td>
                        <code>{ex.id}</code>
                      </td>
                      <td>{ex.label}</td>
                      <td className="exit-col-type">
                        <span className="exit-proto-badge" data-proto={proto}>
                          {protoLabel(ex)}
                        </span>
                      </td>
                      <td className="exit-col-ip">
                        <code>{exitEndpointHost(ex)}</code>
                      </td>
                      <td className="exit-col-port">
                        <code>{exitEndpointPort(ex)}</code>
                      </td>
                      <td className="exit-col-transport">
                        <code>{exitTransport(ex)}</code>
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
                        <button
                          type="button"
                          className="geo-domain-remove remove-custom-exit"
                          data-id={ex.id}
                          title={t("common.delete")}
                          onClick={() => onDelete(ex.id)}
                        >
                          {t("common.delete")}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="exit-servers-toolbar">
          <button type="button" id="exit-add-open" className="primary" onClick={onOpenAdd}>
            {t("exits.add")}
          </button>
          <button type="button" id="exits-speedtest-open" onClick={onOpenSpeedtest}>
            {t("exits.speedtest")}
          </button>
          <div className="exit-servers-toolbar-right">
            <span id="routing-status" className="hint" role="status">
              {status}
            </span>
            <button
              id="save-routing"
              type="button"
              className={`primary${busy ? " is-saving" : ""}`}
              disabled={busy}
              onClick={onSave}
            >
              {t("common.save_apply")}
            </button>
          </div>
        </div>
        <details className="exit-tunnel-details" id="exit-tunnel-details">
          <summary>{t("exits.manual")}</summary>
          <p className="hint">{t("exits.keys_hint")}</p>
          <div className="exit-tunnel-form">
            {(
              [
                ["id", "ID", "exit-tunnel-id", "tokyo"],
                ["label", t("common.title"), "exit-tunnel-label", ""],
                ["endpoint", "Endpoint (IP:port)", "exit-tunnel-endpoint", "host:port"],
                [
                  "peer_public_key",
                  t("exits.pub"),
                  "exit-tunnel-peer-key",
                  t("exits.peer_pub_ph"),
                ],
                [
                  "private_key",
                  "Private Key enter_node",
                  "exit-tunnel-private-key",
                  t("exits.awg_priv_ph"),
                ],
                [
                  "address",
                  t("exits.address"),
                  "exit-tunnel-address",
                  "enter-tunnel-ip/32",
                ],
              ] as const
            ).map(([key, label, id, ph]) => (
              <label className="ui-field" key={key}>
                <span className="ui-field-label">{label}</span>
                <input
                  type="text"
                  id={id}
                  placeholder={ph}
                  autoComplete="off"
                  spellCheck={false}
                  value={rescueForm[key]}
                  onChange={(e) => setRescue({ [key]: e.target.value })}
                />
              </label>
            ))}
            <div className="exit-tunnel-actions">
              <button type="button" id="exit-tunnel-gen-key" onClick={onGenKey}>
                {t("exits.gen_keys")}
              </button>
              <button type="button" id="exit-add-btn" onClick={onAddManual}>
                {t("exits.add_manual")}
              </button>
              <span id="exit-tunnel-pub-hint" className="hint">
                {rescueForm.hint}
              </span>
            </div>
          </div>
        </details>
      </div>
    </>
  );
}