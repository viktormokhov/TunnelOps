/** Модалка включения/настройки протокола. */

import { useEffect, useRef, useState, type FormEvent } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { ProtocolCfg, ProtocolsMap } from "../shell/ShellContext";
import {
  disableProtocolConfirm,
  PROTOCOL_META,
  type ProtocolId,
} from "../tabs/settings/protocolMeta";
import { confirmDialog } from "../ui/confirmDialog";
import { SniCombo } from "../ui/SniCombo";

type ListenPort = { proto?: string; port: number; process?: string };

type Props = {
  protocolId: ProtocolId | null;
  protocols: ProtocolsMap;
  suggestedEndpoint: string;
  listenPorts: ListenPort[];
  onClose: () => void;
  onProtocols: (next: ProtocolsMap, listenPorts?: ListenPort[]) => void;
  onApplied: (ok: boolean) => void;
};

function formatStepLine(line: string): string {
  return String(line || "")
    .replace(/^apply-protocol-amnezia:\s*/i, "")
    .replace(/^apply-protocol-wireguard:\s*/i, "")
    .replace(/^apply-protocol-vless:\s*/i, "")
    .trim();
}

function PortsHint({
  transport,
  ports,
}: {
  transport: string;
  ports: ListenPort[];
}) {
  const want = transport.toLowerCase();
  const matched = ports.filter((r) => !want || r.proto === want);
  const other = want ? ports.filter((r) => r.proto && r.proto !== want) : [];
  const rows = [...matched, ...other];
  if (!rows.length) {
    return (
      <div className="ports-busy">
        <span className="ports-busy-label">{t("proto.ports_unknown")}</span>
      </div>
    );
  }
  const limit = 16;
  return (
    <div className="ports-busy">
      <span className="ports-busy-label">{t("proto.ports_busy")}</span>
      <span className="ports-busy-list">
        {rows.slice(0, limit).map((r) => {
          const proto = String(r.proto || "").toUpperCase();
          const who = r.process ? String(r.process) : "";
          const title = who ? `${proto}/${r.port} · ${who}` : `${proto}/${r.port}`;
          const dim = want && r.proto !== want ? " is-other" : "";
          return (
            <span className={`port-chip${dim}`} title={title} key={`${proto}-${r.port}-${who}`}>
              <span className="port-chip-proto">{proto}</span>
              <span className="port-chip-num">{r.port}</span>
              {who ? <span className="port-chip-who">{who}</span> : null}
            </span>
          );
        })}
        {rows.length > limit ? (
          <span className="port-chip is-more">+{rows.length - limit}</span>
        ) : null}
      </span>
    </div>
  );
}

export function ProtocolModal({
  protocolId,
  protocols,
  suggestedEndpoint,
  listenPorts,
  onClose,
  onProtocols,
  onApplied,
}: Props) {
  const [status, setStatus] = useState("");
  const [hint, setHint] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [stepMode, setStepMode] = useState<{ failed?: boolean; running?: boolean }>(
    {},
  );
  const [saving, setSaving] = useState(false);
  const [ports, setPorts] = useState(listenPorts);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepsBox = useRef<HTMLUListElement>(null);

  const meta = protocolId ? PROTOCOL_META[protocolId] : null;
  const cfg: ProtocolCfg = (protocolId && protocols[protocolId]) || {};

  const cfgSni = cfg.server_name || "www.vk.com";
  const cfgDest = cfg.dest || `${cfgSni}:443`;
  const [sni, setSni] = useState(cfgSni);
  const [dest, setDest] = useState(cfgDest);

  useEffect(() => {
    setSni(cfgSni);
    setDest(cfgDest);
  }, [protocolId, cfgSni, cfgDest]);

  useEffect(() => {
    setPorts(listenPorts);
  }, [listenPorts]);

  useEffect(() => {
    if (!protocolId || !meta) return;
    setStatus("");
    setSteps([]);
    setStepMode({});
    const awgOn = !!protocols.amnezia?.enabled;
    const wgNeedsAwg = protocolId === "wireguard" && !awgOn;
    setHint(wgNeedsAwg ? t("clients.wg_needs_awg") : t("proto.save_on_hint"));
    void (async () => {
      try {
        const data = (await api("/api/settings/protocols")) as {
          protocols?: ProtocolsMap;
          listen_ports?: ListenPort[];
          suggested_endpoint?: string;
        } | null;
        if (data?.protocols) onProtocols(data.protocols, data.listen_ports);
        if (Array.isArray(data?.listen_ports)) setPorts(data.listen_ports);
      } catch {
        /* keep cached */
      }
    })();
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [protocolId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (stepsBox.current) stepsBox.current.scrollTop = stepsBox.current.scrollHeight;
  }, [steps, stepMode]);

  if (!protocolId || !meta) return null;

  const awgOn = !!protocols.amnezia?.enabled;
  const wgNeedsAwg = protocolId === "wireguard" && !awgOn;
  const enableLocked = wgNeedsAwg && !cfg.enabled;
  const isVless = protocolId === "vless_reality";
  const transport = meta.transport.toUpperCase();
  const endpointVal = (cfg.endpoint_host || suggestedEndpoint || "").trim();
  function renderSteps(lines: string[], mode: { failed?: boolean; running?: boolean }) {
    setSteps(lines.map(formatStepLine).filter(Boolean));
    setStepMode(mode);
  }

  async function pollJob(jobId: string) {
    const startedAt = Date.now();
    let fetchFails = 0;
    const tick = async () => {
      if (Date.now() - startedAt > 180000) {
        const msg = t("apply.timeout");
        setStatus(msg);
        renderSteps([msg], { failed: true });
        setSaving(false);
        return;
      }
      let job: { status?: string; lines?: string[] } | null;
      try {
        job = (await api(
          `/api/settings/protocols/jobs/${encodeURIComponent(jobId)}`,
        )) as { status?: string; lines?: string[] } | null;
        fetchFails = 0;
      } catch (err) {
        fetchFails += 1;
        const raw = err instanceof Error ? err.message : t("job.error");
        const msg =
          /failed to fetch|networkerror|load failed/i.test(raw) && fetchFails < 8
            ? null
            : /failed to fetch|networkerror|load failed/i.test(raw)
              ? t("apply.lost_conn")
              : raw;
        if (!msg) {
          pollRef.current = setTimeout(tick, 1000);
          return;
        }
        setStatus(msg);
        renderSteps([msg], { failed: true });
        setSaving(false);
        return;
      }
      if (!job) {
        pollRef.current = setTimeout(tick, 800);
        return;
      }
      const lines = Array.isArray(job.lines) ? job.lines : [];
      const running = job.status === "running" || job.status === "pending";
      const failed = job.status === "error";
      renderSteps(lines.length ? lines : [t("apply.waiting")], { failed, running });
      if (running) {
        setStatus(t("common.applying"));
        pollRef.current = setTimeout(tick, 700);
        return;
      }
      setSaving(false);
      setStatus(failed ? t("common.has_errors") : t("common.done"));
      const refreshed = (await api("/api/settings/protocols")) as {
        protocols?: ProtocolsMap;
        listen_ports?: ListenPort[];
      } | null;
      if (refreshed?.protocols) onProtocols(refreshed.protocols, refreshed.listen_ports);
      onApplied(!failed);
      if (!failed) setTimeout(onClose, 1100);
    };
    await tick();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!protocolId || !meta) return;
    const id = protocolId;
    const form = e.target as HTMLFormElement;
    const enabled = !!(form.elements.namedItem("protocol-enabled") as HTMLInputElement | null)
      ?.checked;
    if (id === "wireguard" && enabled && !awgOn) {
      setStatus(t("clients.enable_awg_first"));
      return;
    }
    const listenPort = Number(
      (form.elements.namedItem("protocol-listen-port") as HTMLInputElement).value || 0,
    );
    const endpointHost = (
      form.elements.namedItem("protocol-endpoint-host") as HTMLInputElement
    ).value.trim();
    const patch: Record<string, ProtocolCfg> = {
      [id]: { enabled, listen_port: listenPort, endpoint_host: endpointHost },
    };
    if (isVless) {
      patch[id].server_name = (
        form.elements.namedItem("protocol-server-name") as HTMLInputElement
      ).value.trim();
      patch[id].dest = (
        form.elements.namedItem("protocol-dest") as HTMLInputElement
      ).value.trim();
    } else {
      patch[id].dns_primary = (
        form.elements.namedItem("protocol-dns-primary") as HTMLInputElement
      ).value.trim();
      patch[id].dns_secondary = (
        form.elements.namedItem("protocol-dns-secondary") as HTMLInputElement
      ).value.trim();
    }
    if (enabled && !endpointHost) {
      setStatus(t("clients.need_endpoint"));
      return;
    }
    if (enabled) {
      const prev = protocols[id] || {};
      const ignore = prev.enabled && prev.listen_port ? Number(prev.listen_port) : null;
      const clash = ports.find((r) => {
        const p = Number(r.port);
        if (!listenPort || p !== listenPort) return false;
        if (ignore != null && p === ignore) return false;
        const proto = String(r.proto || "").toLowerCase();
        return !meta.transport || !proto || proto === meta.transport;
      });
      if (clash) {
        const detail = `${String(clash.proto || "").toUpperCase()}/${clash.port}${
          clash.process ? ` (${clash.process})` : ""
        }`;
        setStatus(
          t("proto.port_busy", { port: String(listenPort), detail }),
        );
        return;
      }
    }
    const wasOn = !!cfg.enabled;
    if (wasOn && !enabled) {
      if (!(await confirmDialog(disableProtocolConfirm(meta.title), { danger: true }))) return;
    }
    setSaving(true);
    setStatus(t("common.applying"));
    renderSteps([t("common.saving_alt")], { running: true });
    let data: {
      protocols?: ProtocolsMap;
      job_id?: string;
      steps?: string[];
      ok?: boolean;
      listen_ports?: ListenPort[];
    } | null;
    try {
      data = (await api("/api/settings/protocols", {
        method: "PUT",
        body: JSON.stringify(patch),
      })) as typeof data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("common.error");
      setStatus(msg);
      renderSteps([msg], { failed: true });
      setSaving(false);
      return;
    }
    if (!data?.protocols) {
      setStatus(t("common.error"));
      setSaving(false);
      return;
    }
    onProtocols(data.protocols, data.listen_ports);
    if (data.job_id) {
      renderSteps(data.steps || [t("common.saved_applying")], { running: true });
      await pollJob(data.job_id);
      return;
    }
    const stepLines = Array.isArray(data.steps) ? data.steps.filter(Boolean) : [];
    const failed =
      data.ok === false || stepLines.some((s) => /FAIL/i.test(String(s)));
    renderSteps(stepLines.length ? stepLines : [failed ? t("common.error") : t("common.done")], {
      failed,
    });
    setStatus(failed ? t("common.has_errors") : t("common.done"));
    setSaving(false);
    onApplied(!failed);
    if (!failed) setTimeout(onClose, 900);
  }

  return (
    <div id="protocol-modal" className="modal" role="dialog" aria-modal="true">
      <div className="modal-backdrop" onClick={onClose} />
      <div className="modal-card">
        <header className="modal-header">
          <h3 id="protocol-modal-title">{meta.title}</h3>
          <button
            type="button"
            className="modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <form
          key={protocolId}
          className="settings-form"
          style={{ padding: "0 1.15rem 0.5rem" }}
          onSubmit={onSubmit}
        >
          <label className="client-detail-all-traffic" htmlFor="protocol-enabled">
            <input
              type="checkbox"
              id="protocol-enabled"
              name="protocol-enabled"
              className="ui-toggle"
              defaultChecked={!!cfg.enabled && !enableLocked}
              disabled={enableLocked}
            />
            <span className="toggle-ui" aria-hidden="true" />
            <span className="client-detail-all-traffic-text">{t("clients.enable_for")}</span>
          </label>
          {wgNeedsAwg ? (
            <p className="hint" style={{ margin: "0.15rem 0 0.5rem" }}>
              {t("proto.enable_awg_first")}
            </p>
          ) : null}
          <label className="ui-field">
            <span className="ui-field-label">Listen port ({transport})</span>
            <input
              type="number"
              name="protocol-listen-port"
              className="no-spin"
              min={1}
              max={65535}
              inputMode="numeric"
              defaultValue={
                isVless ? String(cfg.listen_port || 443) : String(cfg.listen_port || "")
              }
              autoComplete="off"
            />
          </label>
          <PortsHint transport={meta.transport} ports={ports} />
          <label className="ui-field">
            <span className="ui-field-label">{t("proto.endpoint_host")}</span>
            <input
              type="text"
              name="protocol-endpoint-host"
              defaultValue={endpointVal}
              autoComplete="off"
              placeholder={t("clients.endpoint_label")}
            />
          </label>
          {isVless ? (
            <>
              <label className="ui-field">
                <span className="ui-field-label">SNI / server_name</span>
                <SniCombo
                  name="protocol-server-name"
                  value={sni}
                  onChange={setSni}
                  onPick={(host) => setDest(`${host}:443`)}
                />
              </label>
              <p className="hint ui-field-hint">{t("proto.sni_hint")}</p>
              <label className="ui-field">
                <span className="ui-field-label">
                  Reality dest{" "}
                  <span className="hint-inline">{t("exit.dest_hint")}</span>
                </span>
                <input
                  type="text"
                  name="protocol-dest"
                  value={dest}
                  onChange={(e) => setDest(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <p className="hint ui-field-hint">{t("proto.dest_hint")}</p>
            </>
          ) : (
            <>
              <p className="hint" style={{ margin: "0.15rem 0 0.5rem" }}>
                {t("proto.endpoint_hint")}
              </p>
              <label className="ui-field">
                <span className="ui-field-label">DNS primary</span>
                <input
                  type="text"
                  name="protocol-dns-primary"
                  defaultValue={cfg.dns_primary || ""}
                  autoComplete="off"
                />
              </label>
              <label className="ui-field">
                <span className="ui-field-label">DNS secondary</span>
                <input
                  type="text"
                  name="protocol-dns-secondary"
                  defaultValue={cfg.dns_secondary || ""}
                  autoComplete="off"
                />
              </label>
            </>
          )}
          <p className="hint">{hint}</p>
          <ul
            ref={stepsBox}
            className={`protocol-apply-steps${steps.length ? "" : " hidden"}`}
            aria-live="polite"
          >
            {steps.map((line, i) => {
              const bad = /FAIL|ERROR:/i.test(line);
              const last = i === steps.length - 1;
              const cls = bad
                ? "is-err"
                : last && stepMode.running
                  ? "is-run"
                  : "is-ok";
              return (
                <li className={`protocol-apply-step ${cls}`} key={`${i}-${line}`}>
                  <span className="protocol-apply-mark" aria-hidden="true" />
                  <span className="protocol-apply-text">{line}</span>
                </li>
              );
            })}
          </ul>
          <div className="settings-form-footer">
            <button type="submit" className="primary" disabled={saving}>
              {t("common.save")}
            </button>
            <span className="hint" role="status">
              {status}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
