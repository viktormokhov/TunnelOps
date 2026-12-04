/** Вкладка «Настройки». */

import { useEffect, useState, type FormEvent } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { useShell, type ProtocolsMap } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import {
  PROTOCOL_META,
  PROTOCOL_ORDER,
  protocolDesc,
  type ProtocolId,
} from "./protocolMeta";

type AccessPolicy = {
  lan_cidr?: string;
  peer_isolation?: boolean;
  lan_allow?: string[];
  admin_ips?: string[];
};

type Props = {
  onOpenProtocol: (id: ProtocolId) => void;
  protocolsHint: string;
};

export function SettingsPanel({ onOpenProtocol, protocolsHint }: Props) {
  const { boot, protocols, routing, setRouting } = useShell();
  const lanOn = !!boot?.enable_lan_access;

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.settings")}</h2>
      </div>
      <div className="settings-grid settings-grid-v2">
        <div className="settings-col">
          <ProtocolsTile
            protocols={protocols}
            hint={protocolsHint}
            onOpen={onOpenProtocol}
          />
          <AccessTile lanOn={lanOn} routing={routing} setRouting={setRouting} />
        </div>
        <div className="settings-col">
          <DnsTile />
          <LlmTile />
        </div>
        <BackupTile />
      </div>
    </>
  );
}

function ProtocolsTile({
  protocols,
  hint,
  onOpen,
}: {
  protocols: ProtocolsMap;
  hint: string;
  onOpen: (id: ProtocolId) => void;
}) {
  return (
    <article className="settings-tile settings-tile-compact" aria-labelledby="settings-protocols-title">
      <header className="settings-tile-head">
        <span className="settings-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path
              fill="currentColor"
              d="M12 2a5 5 0 015 5v1.17A7.002 7.002 0 0119 14v1H5v-1a7.002 7.002 0 012-4.83V7a5 5 0 015-5zm0 2a3 3 0 00-3 3v.76c.95-.48 2.02-.76 3-.76s2.05.28 3 .76V7a3 3 0 00-3-3zm-5.5 13h11a2.5 2.5 0 010 5h-11a2.5 2.5 0 010-5zm1.75 1.5a1 1 0 100 2 1 1 0 000-2zm7.5 0a1 1 0 100 2 1 1 0 000-2z"
            />
          </svg>
        </span>
        <div>
          <h3 id="settings-protocols-title">{t("settings.vpn_clients")}</h3>
          <p className="settings-tile-desc">{t("settings.available")}</p>
        </div>
      </header>
      <div id="protocols-list" className="protocols-list">
        {PROTOCOL_ORDER.map((id) => {
          const meta = PROTOCOL_META[id];
          const cfg = protocols[id] || {};
          const port =
            cfg.listen_port != null ? ` · :${cfg.listen_port}` : "";
          const badgeHtml = cfg.enabled ? t("proto.badge_on") : t("proto.badge_off");
          return (
            <button
              type="button"
              className="protocol-row"
              key={id}
              onClick={() => onOpen(id)}
            >
              <span className="protocol-row-main">
                <span className="protocol-row-title">{meta.title}</span>
                <span className="protocol-row-desc">
                  {protocolDesc(id)}
                  {port}
                </span>
              </span>
              <span dangerouslySetInnerHTML={{ __html: badgeHtml }} />
            </button>
          );
        })}
      </div>
      <p className="hint" id="protocols-status" role="status">
        {hint}
      </p>
    </article>
  );
}

function AccessTile({
  lanOn,
  routing,
  setRouting,
}: {
  lanOn: boolean;
  routing: ReturnType<typeof useShell>["routing"];
  setRouting: ReturnType<typeof useShell>["setRouting"];
}) {
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [status, setStatus] = useState("");
  const [statusOk, setStatusOk] = useState<boolean | null>(null);
  const [peer, setPeer] = useState(true);
  const [failClosed, setFailClosed] = useState(true);
  const [cidr, setCidr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const data = (await api("/api/settings/access-policy")) as {
          policy?: AccessPolicy;
        } | null;
        if (data?.policy) {
          setPolicy(data.policy);
          setPeer(data.policy.peer_isolation !== false);
          setCidr(data.policy.lan_cidr || "");
        }
      } catch {
        /* ignore */
      }
    })();
  }, []);

  useEffect(() => {
    if (routing) setFailClosed(routing.fail_closed !== false);
  }, [routing]);

  const hint = (() => {
    if (!policy) return "";
    const lanN = (policy.lan_allow || []).length;
    const admN = (policy.admin_ips || []).length;
    const parts: string[] = [];
    if (lanOn) parts.push(t("settings.lan_allow", { n: lanN }));
    parts.push(t("settings.admins", { n: admN }) + (admN ? "" : t("settings.admins_empty")));
    return parts.join(" · ");
  })();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.saving"));
      setStatusOk(null);
      const body: Record<string, unknown> = { peer_isolation: peer };
      if (lanOn) body.lan_cidr = cidr.trim();
      const data = (await api("/api/settings/access-policy", {
        method: "PUT",
        body: JSON.stringify(body),
      })) as { ok?: boolean; policy?: AccessPolicy; steps?: string[] } | null;
      if (!data) {
        setStatus(t("common.error"));
        setStatusOk(false);
        return;
      }
      let failClosedOk = true;
      const want = failClosed;
      if (routing && routing.fail_closed !== want) {
        const routeBody = {
          default_exit: routing.default_exit,
          exit_colors: routing.exit_colors || {},
          domain_routes: routing.domain_routes || [],
          ip_cidr_routes: routing.ip_cidr_routes || [],
          custom_exits: routing.custom_exits || [],
          fail_closed: want,
        };
        const routed = (await api("/api/routing/settings", {
          method: "PUT",
          body: JSON.stringify(routeBody),
        })) as Record<string, unknown> | null;
        failClosedOk = !!routed;
        if (routed) {
          const light = (await api("/api/routing/settings?light=1")) as
            | (typeof routing & object)
            | null;
          if (light) setRouting(light);
        }
      }
      if (data.policy) setPolicy(data.policy);
      const ok = !!data.ok && failClosedOk;
      setStatus(ok ? t("common.saved") : (data.steps || []).join(" · ") || t("common.error"));
      setStatusOk(ok);
    });
  }

  return (
    <article className="settings-tile settings-tile-compact" aria-labelledby="settings-access-title">
      <header className="settings-tile-head">
        <span className="settings-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path
              fill="currentColor"
              d="M12 2a5 5 0 015 5v2h1a2 2 0 012 2v9a2 2 0 01-2 2H6a2 2 0 01-2-2v-9a2 2 0 012-2h1V7a5 5 0 015-5zm0 2a3 3 0 00-3 3v2h6V7a3 3 0 00-3-3zm0 9a1.75 1.75 0 00-.75 3.33V18h1.5v-1.67A1.75 1.75 0 0012 13z"
            />
          </svg>
        </span>
        <div>
          <h3 id="settings-access-title">{t("settings.network")}</h3>
          <p className="settings-tile-desc">
            {lanOn ? t("settings.access_lan") : t("settings.access_nolan")}
          </p>
        </div>
      </header>
      <form className="settings-form" onSubmit={onSubmit}>
        {lanOn ? (
          <label className="ui-field">
            <span className="ui-field-label">{t("settings.home_cidr")}</span>
            <input
              type="text"
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="CIDR from config"
              autoComplete="off"
            />
          </label>
        ) : null}
        <label
          className="client-detail-all-traffic"
          htmlFor="access-peer-isolation"
          style={{ marginTop: "0.6rem" }}
        >
          <input
            type="checkbox"
            id="access-peer-isolation"
            className="ui-toggle"
            checked={peer}
            onChange={(e) => setPeer(e.target.checked)}
          />
          <span className="toggle-ui" aria-hidden="true" />
          <span className="client-detail-all-traffic-text">
            {t("settings.clients_isolated")}
          </span>
        </label>
        <label
          className="client-detail-all-traffic"
          htmlFor="routing-fail-closed"
          style={{ marginTop: "0.55rem" }}
        >
          <input
            type="checkbox"
            id="routing-fail-closed"
            className="ui-toggle"
            checked={failClosed}
            onChange={(e) => setFailClosed(e.target.checked)}
          />
          <span className="toggle-ui" aria-hidden="true" />
          <span className="client-detail-all-traffic-text">{t("settings.fail_closed")}</span>
        </label>
        <p className="hint" style={{ marginTop: "0.35rem" }}>
          {t("settings.fail_closed_hint")}
        </p>
        <p className="hint" style={{ marginTop: "0.5rem" }}>
          {hint}
        </p>
        <div className="settings-form-footer">
          <button type="submit" className={`primary${busy ? " is-saving" : ""}`} disabled={busy}>
            {t("common.save")}
          </button>
          <span
            className={`hint${statusOk === true ? " is-ok" : ""}${statusOk === false ? " is-err" : ""}`}
            role="status"
          >
            {status}
          </span>
        </div>
      </form>
    </article>
  );
}

function DnsTile() {
  const { boot } = useShell();
  if (!boot) return null;
  const showSecondary =
    !!boot.dns_secondary && boot.dns_secondary !== boot.dns_primary;
  return (
    <article className="settings-tile settings-tile-compact" aria-labelledby="settings-dns-title">
      <header className="settings-tile-head">
        <span className="settings-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path
              fill="currentColor"
              d="M12 2l7.5 3.2v5.3c0 4.7-3.1 9-7.5 10.5C7.6 19.5 4.5 15.2 4.5 10.5V5.2L12 2zm0 2.2L6.5 6.5v4c0 3.7 2.4 7.1 5.5 8.4 3.1-1.3 5.5-4.7 5.5-8.4v-4L12 4.2zm0 3.3a3.5 3.5 0 110 7 3.5 3.5 0 010-7zm0 2a1.5 1.5 0 100 3 1.5 1.5 0 000-3z"
            />
          </svg>
        </span>
        <div>
          <h3 id="settings-dns-title">{t("settings.dns_title")}</h3>
          <p className="settings-tile-desc">{t("settings.dns_clients")}</p>
        </div>
      </header>
      <div className="settings-dns-row">
        <code className="settings-dns-code">{boot.dns_primary}</code>
        {showSecondary ? (
          <code className="settings-dns-code">{boot.dns_secondary}</code>
        ) : null}
      </div>
      <a
        className="settings-link-btn"
        href={boot.adguard_ui_url}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>{t("settings.open_adguard")}</span>
        <span aria-hidden="true">↗</span>
      </a>
    </article>
  );
}

function LlmTile() {
  const [apiBase, setApiBase] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [keyHint, setKeyHint] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const data = (await api("/api/settings/llm")) as {
          api_base?: string;
          model?: string;
          api_key_configured?: boolean;
        } | null;
        if (!data) return;
        setApiBase(data.api_base || "");
        setModel(data.model || "");
        setKeyHint(data.api_key_configured ? t("llm.key_set") : t("llm.key_missing"));
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();
  }, []);

  async function save() {
    const body: Record<string, string> = { api_base: apiBase, model };
    if (apiKey.trim()) body.api_key = apiKey.trim();
    setStatus(t("common.saving_alt"));
    const data = (await api("/api/settings/llm", {
      method: "PUT",
      body: JSON.stringify(body),
    })) as { api_key_configured?: boolean } | null;
    setApiKey("");
    setStatus(t("common.saved"));
    if (data) {
      setKeyHint(data.api_key_configured ? t("llm.key_set") : t("llm.key_missing"));
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await withBusy(busy, setBusy, async () => {
      try {
        await save();
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function onTest() {
    await withBusy(busy, setBusy, async () => {
      setStatus(t("llm.checking"));
      try {
        await save();
        const data = (await api("/api/settings/llm/test", {
          method: "POST",
          body: "{}",
        })) as { ok?: boolean; sample?: string; error?: string } | null;
        if (!data) return;
        setStatus(
          data.ok
            ? `OK · ${String(data.sample || "").replace(/\s+/g, " ").slice(0, 80)}`
            : t("common.error_mid") + (data.error || "unknown"),
        );
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <article className="settings-tile settings-tile-compact" aria-labelledby="settings-llm-title">
      <header className="settings-tile-head">
        <span className="settings-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path
              fill="currentColor"
              d="M9.5 3l1.1 3.3L14 7.5l-3.4 1.2L9.5 12l-1.1-3.3L5 7.5l3.4-1.2L9.5 3zm7.2 5.5l.7 2.1 2.1.7-2.1.8-.7 2.1-.8-2.1-2.1-.8 2.1-.7.8-2.1zM7.8 13.8l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6z"
            />
          </svg>
        </span>
        <div>
          <h3 id="settings-llm-title">{t("llm.title")}</h3>
          <p className="settings-tile-desc">{t("llm.lead")}</p>
        </div>
      </header>
      <form className="settings-form" onSubmit={onSubmit}>
        <label className="ui-field">
          <span className="ui-field-label">API base</span>
          <input
            type="url"
            value={apiBase}
            onChange={(e) => setApiBase(e.target.value)}
            placeholder="https://api.openai.com/v1"
            autoComplete="off"
          />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">{t("common.model")}</span>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="gpt-4.1-mini"
            autoComplete="off"
          />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">API key</span>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={t("llm.key_ph")}
            autoComplete="new-password"
          />
          <span className="ui-field-hint">{keyHint}</span>
        </label>
        <div className="settings-form-footer">
          <button type="submit" className="primary" disabled={busy}>
            {t("llm.save")}
          </button>
          <button type="button" className="settings-ghost-btn" disabled={busy} onClick={onTest}>
            {t("common.check")}
          </button>
          <span className="hint" role="status">
            {status}
          </span>
        </div>
      </form>
    </article>
  );
}

function BackupTile() {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function onBackup() {
    await withBusy(busy, setBusy, async () => {
      setStatus(t("backup.preparing"));
      try {
        const r = await fetch("/api/settings/backup");
        if (r.status === 401) {
          location.href = "/login";
          return;
        }
        if (!r.ok) throw new Error(await r.text());
        const blob = await r.blob();
        const dispo = r.headers.get("Content-Disposition") || "";
        const match = dispo.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : "tunnelops-backup.json";
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        setStatus(t("backup.downloaded"));
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  }

  async function onRestore() {
    await withBusy(busy, setBusy, async () => {
      if (!file) {
        setStatus(t("backup.choose_file"));
        return;
      }
      if (!window.confirm(t("backup.confirm"))) return;
      setStatus(t("backup.restoring"));
      try {
        const text = await file.text();
        const payload = JSON.parse(text);
        const data = (await api("/api/settings/restore", {
          method: "POST",
          body: JSON.stringify(payload),
        })) as { steps?: string[] } | null;
        if (!data) return;
        const steps = data.steps || [];
        setStatus(
          steps.length
            ? t("backup.restored", {
                steps: steps.slice(0, 4).join("; ") + (steps.length > 4 ? "…" : ""),
              })
            : t("common.done"),
        );
        setFile(null);
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  }

  return (
    <article
      className="settings-tile settings-tile-compact settings-tile-backup settings-tile-span"
      aria-labelledby="settings-backup-title"
    >
      <header className="settings-tile-head">
        <span className="settings-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            <path
              fill="currentColor"
              d="M6.5 4A2.5 2.5 0 004 6.5V9h2.5A1.5 1.5 0 018 10.5V18h8v-7.5A1.5 1.5 0 0117.5 9H20V6.5A2.5 2.5 0 0017.5 4h-11zM4 11v6.5A2.5 2.5 0 006.5 20h11a2.5 2.5 0 002.5-2.5V11h-2.5a.5.5 0 00-.5.5V18H7v-6.5a.5.5 0 00-.5-.5H4zm8-5.25a.75.75 0 01.75.75v4.19l1.22-1.22a.75.75 0 111.06 1.06l-2.5 2.5a.75.75 0 01-1.06 0l-2.5-2.5a.75.75 0 111.06-1.06l1.22 1.22V6.5A.75.75 0 0112 5.75z"
            />
          </svg>
        </span>
        <div>
          <h3 id="settings-backup-title">{t("backup.title")}</h3>
          <p className="settings-tile-desc">{t("backup.lead")}</p>
        </div>
      </header>
      <div className="settings-backup-row">
        <button
          type="button"
          className={`backup-download${busy ? " is-saving" : ""}`}
          disabled={busy}
          onClick={onBackup}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 4v10M8 10l4 4 4-4M5 19h14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{t("backup.download")}</span>
        </button>
        <div className="backup-restore">
          <div className="backup-restore-head">
            <span>{t("backup.restore_file")}</span>
            <span className="backup-restore-warn">{t("common.irreversible")}</span>
          </div>
          <div className="backup-restore-controls">
            <input
              type="file"
              id="settings-restore-file"
              className="backup-file-input"
              accept=".json,application/json"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
            <label
              htmlFor="settings-restore-file"
              className={`backup-file-pick${file ? " has-file" : ""}`}
            >
              {file ? file.name : t("backup.choose")}
            </label>
            <button
              type="button"
              className="backup-restore-btn"
              disabled={!file || busy}
              onClick={onRestore}
            >
              {t("backup.restore")}
            </button>
          </div>
        </div>
      </div>
      <span className="hint" role="status">
        {status}
      </span>
    </article>
  );
}
