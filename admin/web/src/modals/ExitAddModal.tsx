/** Модалка провижининга новой exit-ноды. */

import { useEffect, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import { withBusy } from "../ui/busy";
import { SniCombo } from "../ui/SniCombo";
import {
  EMPTY_OBFUSCATION,
  ExitObfuscationFields,
  obfuscationFromApi,
  obfuscationPayload,
  type ObfuscationValues,
} from "./ExitObfuscationFields";

const COLOR_SWATCHES = [
  "#22c55e",
  "#a78bfa",
  "#38bdf8",
  "#f59e0b",
  "#f43f5e",
  "#14b8a6",
];

type Props = {
  open: boolean;
  onClose: () => void;
  onJobStarted: (jobId: string, exitId: string) => void;
};

export function ExitAddModal({ open, onClose, onJobStarted }: Props) {
  const [id, setId] = useState("");
  const [label, setLabel] = useState("");
  const [protocol, setProtocol] = useState("awg");
  const [sshHost, setSshHost] = useState("");
  const [sshPort, setSshPort] = useState("22");
  const [sshUser, setSshUser] = useState("root");
  const [authMode, setAuthMode] = useState("key");
  const [sshKey, setSshKey] = useState("");
  const [sshPassword, setSshPassword] = useState("");
  const [listenPort, setListenPort] = useState("");
  const [color, setColor] = useState("#38bdf8");
  const [realitySni, setRealitySni] = useState("www.vk.com");
  const [realityDest, setRealityDest] = useState("www.vk.com:443");
  const [ddns, setDdns] = useState(false);
  const [ddnsHost, setDdnsHost] = useState("");
  const [ddnsProvider, setDdnsProvider] = useState("duckdns");
  const [ddnsToken, setDdnsToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [obfuscation, setObfuscation] = useState<ObfuscationValues>(EMPTY_OBFUSCATION);

  const isVless = protocol === "vless-reality";
  const isAwg = protocol === "awg";
  const metaText = isVless ? t("exit.os_vless") : t("exit.os_both");

  useEffect(() => {
    if (!open) return;
    setError("");
    setObfuscation(EMPTY_OBFUSCATION);
  }, [open]);

  useEffect(() => {
    if (!open || protocol !== "awg") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = (await api("/api/routing/tunnels/generate-obfuscation", {
          method: "POST",
          body: "{}",
        })) as { obfuscation?: Record<string, string> } | null;
        if (!cancelled && res?.obfuscation) {
          setObfuscation(obfuscationFromApi(res.obfuscation));
        }
      } catch {
        /* пользователь нажмёт «Сгенерировать» */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, protocol]);

  if (!open) return null;

  async function onProvision() {
    const exitId = id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!exitId || !sshHost.trim()) {
      setError(t("exit.need_id_host"));
      return;
    }
    const allowed = new Set(["awg", "wireguard", "vless-reality"]);
    if (!allowed.has(protocol)) {
      setError(t("proto.unavailable"));
      return;
    }
    let port: number | null = Number(listenPort || 0);
    if (!port) port = null;
    const transport = protocol === "vless-reality" ? "tcp" : "udp";
    const body: Record<string, unknown> = {
      id: exitId,
      label: label.trim() || exitId,
      os: "ubuntu",
      protocol,
      transport,
      ssh_host: sshHost.trim(),
      ssh_port: Number(sshPort || 22),
      ssh_user: (sshUser.trim() || "root") || "root",
      auth_mode: authMode,
      listen_port: port,
      color,
      ddns,
    };
    if (isVless) {
      body.server_name = (realitySni.trim() || "www.vk.com");
      const dest = realityDest.trim();
      if (dest) body.dest = dest;
    }
    if (isAwg) {
      const obf = obfuscationPayload(obfuscation);
      if (!obf.Jc || !obf.H1) {
        setError(t("exit.obfuscation_need"));
        return;
      }
      body.obfuscation = obf;
    }
    if (authMode === "key") body.ssh_private_key = sshKey;
    else body.ssh_password = sshPassword;
    if (ddns) {
      body.ddns_hostname = ddnsHost.trim();
      body.ddns_provider = ddnsProvider;
      if (ddnsProvider === "duckdns") {
        body.ddns_token = ddnsToken;
        if (!body.ddns_hostname || !body.ddns_token) {
          setError(t("exit.need_duckdns"));
          return;
        }
      } else if (!body.ddns_hostname) {
        setError(t("exit.need_ddns_host"));
        return;
      }
    }

    await withBusy(busy, setBusy, async () => {
      try {
        const res = (await api("/api/exits/provision", {
          method: "POST",
          body: JSON.stringify(body),
        })) as { job_id?: string } | null;
        if (res?.job_id) {
          onClose();
          onJobStarted(res.job_id, exitId);
        }
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      }
    });
  }

  return (
    <div id="exit-add-modal" className="modal" role="dialog" aria-modal="true" aria-labelledby="exit-add-modal-title">
      <div className="modal-backdrop" data-close-exit-add onClick={onClose} />
      <div className="modal-card exit-add-card">
        <header className="modal-header">
          <div className="modal-header-stack">
            <h3 id="exit-add-modal-title">{t("exit.new")}</h3>
            <p className="modal-header-meta" id="exit-add-modal-meta">
              {metaText}
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            data-close-exit-add
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="exit-add-body">
          <div className="exit-add-grid">
            <label className="ui-field">
              <span className="ui-field-label">ID</span>
              <input
                type="text"
                id="exit-add-id"
                placeholder="tokyo"
                pattern="[a-z][a-z0-9_-]*"
                autoComplete="off"
                value={id}
                onChange={(e) => setId(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.title")}</span>
              <input
                type="text"
                id="exit-add-label"
                placeholder="Tokyo"
                autoComplete="off"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.os")}</span>
              <select id="exit-add-os" className="ui-select" defaultValue="ubuntu">
                <option value="ubuntu">Ubuntu</option>
              </select>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.protocol")}</span>
              <select
                id="exit-add-protocol"
                className="ui-select"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value)}
              >
                <option value="awg">AmneziaWG</option>
                <option value="wireguard">WireGuard</option>
                <option value="vless-reality">VLESS + Reality</option>
              </select>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">SSH host</span>
              <input
                type="text"
                id="exit-add-ssh-host"
                placeholder="exit.example.com"
                autoComplete="off"
                value={sshHost}
                onChange={(e) => setSshHost(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">SSH port</span>
              <input
                type="number"
                id="exit-add-ssh-port"
                className="no-spin"
                min={1}
                max={65535}
                inputMode="numeric"
                value={sshPort}
                onChange={(e) => setSshPort(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">SSH user</span>
              <input
                type="text"
                id="exit-add-ssh-user"
                autoComplete="off"
                value={sshUser}
                onChange={(e) => setSshUser(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("exit.auth")}</span>
              <select
                id="exit-add-auth-mode"
                className="ui-select"
                value={authMode}
                onChange={(e) => setAuthMode(e.target.value)}
              >
                <option value="key">{t("exit.auth_key")}</option>
                <option value="password">{t("exit.auth_password")}</option>
              </select>
            </label>
          </div>
          <label
            className={`ui-field exit-add-key-field${authMode !== "key" ? " hidden" : ""}`}
            id="exit-add-key-wrap"
          >
            <span className="ui-field-label">{t("exit.ssh_priv")}</span>
            <textarea
              id="exit-add-ssh-key"
              rows={5}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              spellCheck={false}
              value={sshKey}
              onChange={(e) => setSshKey(e.target.value)}
            />
          </label>
          <div className="exit-add-pass-udp-row">
            <label
              className={`ui-field exit-add-pass-field${authMode !== "password" ? " hidden" : ""}`}
              id="exit-add-pass-wrap"
            >
              <span className="ui-field-label">SSH password</span>
              <input
                type="password"
                id="exit-add-ssh-password"
                placeholder="••••••••"
                autoComplete="new-password"
                value={sshPassword}
                onChange={(e) => setSshPassword(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">
                {t("common.port")}{" "}
                <span className="hint-inline">{t("exit.port_hint")}</span>
              </span>
              <input
                type="number"
                id="exit-add-listen-port"
                className="no-spin"
                placeholder="auto"
                min={1024}
                max={65535}
                inputMode="numeric"
                value={listenPort}
                onChange={(e) => setListenPort(e.target.value)}
              />
            </label>
          </div>
          <div
            id="exit-add-reality-wrap"
            className={`exit-add-reality-wrap${isVless ? "" : " hidden"}`}
          >
            <label className="ui-field" id="exit-add-reality-sni-wrap">
              <span className="ui-field-label">SNI / server_name</span>
              <SniCombo
                id="exit-add-reality-sni"
                value={realitySni}
                onChange={setRealitySni}
                onPick={(host) => setRealityDest(`${host}:443`)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">
                Dest <span className="hint-inline">{t("exit.dest_hint")}</span>
              </span>
              <input
                type="text"
                id="exit-add-reality-dest"
                placeholder="www.vk.com:443"
                autoComplete="off"
                spellCheck={false}
                value={realityDest}
                onChange={(e) => setRealityDest(e.target.value)}
              />
            </label>
            <p className="hint">{t("exit.tls_hint")}</p>
          </div>

          {isAwg ? (
            <ExitObfuscationFields
              values={obfuscation}
              onChange={setObfuscation}
              onError={setError}
              disabled={busy}
            />
          ) : null}

          <div className="exit-color-field">
            <span className="ui-field-label">{t("exit.node_color")}</span>
            <div className="exit-color-row">
              <div
                className="exit-color-swatches"
                id="exit-add-color-swatches"
                role="listbox"
                aria-label={t("exit.node_color")}
              >
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    className={`exit-swatch${color.toLowerCase() === sw ? " is-active" : ""}`}
                    data-color={sw}
                    style={{ ["--sw" as string]: sw }}
                    title={sw}
                    onClick={() => setColor(sw)}
                  />
                ))}
              </div>
              <label className="exit-color-custom" title={t("exit.custom_color")}>
                <input
                  type="color"
                  id="exit-add-color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </label>
            </div>
          </div>

          <label className="client-detail-all-traffic exit-add-ddns-toggle" htmlFor="exit-add-ddns">
            <input
              type="checkbox"
              id="exit-add-ddns"
              className="ui-toggle"
              checked={ddns}
              onChange={(e) => setDdns(e.target.checked)}
            />
            <span className="toggle-ui" aria-hidden="true" />
            <span className="client-detail-all-traffic-text">{t("exit.ddns")}</span>
          </label>
          <div
            id="exit-add-ddns-wrap"
            className={`exit-add-ddns-wrap${ddns ? "" : " hidden"}`}
          >
            <label className="ui-field">
              <span className="ui-field-label">
                Hostname <span className="hint-inline">(Endpoint)</span>
              </span>
              <input
                type="text"
                id="exit-add-ddns-host"
                placeholder="myexit.duckdns.org"
                autoComplete="off"
                spellCheck={false}
                value={ddnsHost}
                onChange={(e) => setDdnsHost(e.target.value)}
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.provider")}</span>
              <select
                id="exit-add-ddns-provider"
                className="ui-select"
                value={ddnsProvider}
                onChange={(e) => setDdnsProvider(e.target.value)}
              >
                <option value="duckdns">{t("exit.duckdns")}</option>
                <option value="external">{t("exit.ddns_ready")}</option>
              </select>
            </label>
            <label
              className={`ui-field${
                !ddns || ddnsProvider !== "duckdns" ? " hidden" : ""
              }`}
              id="exit-add-ddns-token-wrap"
            >
              <span className="ui-field-label">DuckDNS token</span>
              <input
                type="password"
                id="exit-add-ddns-token"
                placeholder="token"
                autoComplete="new-password"
                value={ddnsToken}
                onChange={(e) => setDdnsToken(e.target.value)}
              />
            </label>
            <p
              className="hint exit-add-ddns-help"
              dangerouslySetInnerHTML={{ __html: t("exit.ddns_help") }}
            />
          </div>
          {error ? (
            <p id="exit-add-error" className="error exit-add-error" role="alert">
              {error}
            </p>
          ) : (
            <p id="exit-add-error" className="error exit-add-error hidden" role="alert" />
          )}
        </div>
        <footer className="modal-footer exit-add-footer">
          <button type="button" data-close-exit-add onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            id="exit-provision-btn"
            className={`primary${busy ? " is-saving" : ""}`}
            disabled={busy}
            onClick={() => void onProvision()}
          >
            {t("common.install")}
          </button>
        </footer>
      </div>
    </div>
  );
}