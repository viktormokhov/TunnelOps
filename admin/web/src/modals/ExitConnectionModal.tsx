/** Правка ключей туннеля / SSH / obfuscation для exit-ноды. */

import { useEffect, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { ExitRow } from "../routing/types";
import { Modal } from "../ui/Modal";
import { withBusy } from "../ui/busy";
import {
  EMPTY_OBFUSCATION,
  ExitObfuscationFields,
  obfuscationFromApi,
  obfuscationPayload,
  type ObfuscationValues,
} from "./ExitObfuscationFields";

type Props = {
  open: boolean;
  exit: ExitRow | null;
  onClose: () => void;
  onSaved: () => void;
};

type TabId = "tunnel" | "obf" | "ssh";

export function ExitConnectionModal({ open, exit, onClose, onSaved }: Props) {
  const [endpoint, setEndpoint] = useState("");
  const [peerPub, setPeerPub] = useState("");
  const [privKey, setPrivKey] = useState("");
  const [address, setAddress] = useState("10.77.0.2/32");
  const [sshHost, setSshHost] = useState("");
  const [sshPort, setSshPort] = useState("22");
  const [sshUser, setSshUser] = useState("root");
  const [sshAuthMode, setSshAuthMode] = useState<"key" | "password">("key");
  const [sshKey, setSshKey] = useState("");
  const [sshPassword, setSshPassword] = useState("");
  const [hasPriv, setHasPriv] = useState(false);
  const [hasSshKey, setHasSshKey] = useState(false);
  const [hasSshPassword, setHasSshPassword] = useState(false);
  const [obfuscation, setObfuscation] = useState<ObfuscationValues>(EMPTY_OBFUSCATION);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<TabId>("tunnel");

  const proto = String(exit?.protocol || "awg").toLowerCase();
  const isAwg = proto === "awg" || proto === "wireguard";
  const showObf = proto === "awg";

  useEffect(() => {
    if (!open || !exit) return;
    let cancelled = false;
    setError("");
    setPrivKey("");
    setSshKey("");
    setSshPassword("");
    setObfuscation(EMPTY_OBFUSCATION);
    setTab(isAwg ? "tunnel" : "ssh");
    setLoading(true);
    void (async () => {
      try {
        const data = (await api(
          `/api/exits/${encodeURIComponent(exit.id)}/connection`,
        )) as {
          tunnel?: {
            endpoint?: string;
            peer_public_key?: string;
            private_key?: string;
            address?: string;
            obfuscation?: Record<string, string>;
          } | null;
          ssh?: {
            ssh_host?: string;
            ssh_port?: number | string;
            ssh_user?: string;
            auth_mode?: string;
            has_key?: boolean;
            has_password?: boolean;
          } | null;
          has_private_key?: boolean;
        } | null;
        if (cancelled) return;
        const tun = data?.tunnel || exit.tunnel || {};
        setEndpoint(String(tun.endpoint || ""));
        setPeerPub(String(tun.peer_public_key || ""));
        setAddress(String(tun.address || "10.77.0.2/32"));
        setHasPriv(Boolean(data?.has_private_key || tun.private_key));
        setObfuscation(obfuscationFromApi(tun.obfuscation));
        const ssh = data?.ssh || {};
        setSshHost(String(ssh.ssh_host || ""));
        setSshPort(String(ssh.ssh_port || 22));
        setSshUser(String(ssh.ssh_user || "root"));
        const mode =
          String(ssh.auth_mode || "").toLowerCase() === "password"
            ? "password"
            : "key";
        setSshAuthMode(mode);
        setHasSshKey(Boolean(ssh.has_key));
        setHasSshPassword(Boolean(ssh.has_password));
      } catch (err) {
        if (cancelled) return;
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, exit, isAwg]);

  if (!open || !exit) return null;

  const onGenerate = async () => {
    try {
      const res = (await api("/api/routing/tunnels/generate-key", {
        method: "POST",
        body: "{}",
      })) as { private_key?: string } | null;
      if (res?.private_key) {
        setPrivKey(res.private_key);
        setHasPriv(true);
      }
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    }
  };

  const onSubmit = () => {
    void withBusy(busy, setBusy, async () => {
      setError("");
      const body: Record<string, unknown> = {};
      if (isAwg) {
        const tunnel: Record<string, unknown> = {
          endpoint: endpoint.trim(),
          peer_public_key: peerPub.trim(),
          address: address.trim() || "10.77.0.2/32",
        };
        if (privKey.trim()) tunnel.private_key = privKey.trim();
        if (showObf) {
          const obf = obfuscationPayload(obfuscation);
          if (!obf.Jc || !obf.H1) {
            setTab("obf");
            setError(t("exit.obfuscation_need"));
            return;
          }
          tunnel.obfuscation = obf;
        } else {
          tunnel.obfuscation = {};
        }
        body.tunnel = tunnel;
      }
      if (sshAuthMode === "key" && !sshKey.trim() && !hasSshKey) {
        setTab("ssh");
        setError(t("exit.need_ssh_key"));
        return;
      }
      if (sshAuthMode === "password" && !sshPassword.trim() && !hasSshPassword) {
        setTab("ssh");
        setError(t("exit.need_ssh_password"));
        return;
      }
      body.ssh = {
        ssh_host: sshHost.trim(),
        ssh_port: Number(sshPort || 22),
        ssh_user: sshUser.trim() || "root",
        auth_mode: sshAuthMode,
        ...(sshAuthMode === "key" && sshKey.trim()
          ? { ssh_private_key: sshKey.trim() }
          : {}),
        ...(sshAuthMode === "password" && sshPassword.trim()
          ? { ssh_password: sshPassword.trim() }
          : {}),
      };
      try {
        await api(`/api/exits/${encodeURIComponent(exit.id)}/connection`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
        onSaved();
        onClose();
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      }
    });
  };

  const tabs: { id: TabId; label: string; show: boolean }[] = [
    { id: "tunnel", label: t("exit.tunnel_keys"), show: isAwg },
    { id: "obf", label: t("exit.obfuscation"), show: showObf },
    { id: "ssh", label: t("exit.ssh_access"), show: true },
  ];

  return (
    <Modal
      id="exit-connection-modal"
      title={`${t("exit.connection_title")} · ${exit.label || exit.id}`}
      onClose={onClose}
      cardClass="modal-card-wide exit-conn-modal"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy || loading}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || loading}
            onClick={onSubmit}
          >
            {busy ? <span className="btn-spinner" aria-hidden="true" /> : null}
            {t("common.save")}
          </button>
        </>
      }
    >
      <div className={`modal-body exit-conn-body${loading ? " is-loading" : ""}`}>
        {loading ? (
          <div className="exit-conn-loading-overlay" role="status" aria-busy="true">
            <span className="exit-conn-spinner" aria-hidden="true" />
            <span>{t("common.loading")}</span>
          </div>
        ) : null}
        <div className="exit-conn-tabs" role="tablist" aria-label={t("exit.connection_title")}>
          {tabs
            .filter((item) => item.show)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`exit-conn-tab${tab === item.id ? " is-active" : ""}`}
                disabled={loading}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
        </div>

        <div className="exit-conn-pane" role="tabpanel" aria-busy={loading}>
          {tab === "tunnel" && isAwg ? (
            <div className="exit-conn-fields">
              <div className="exit-conn-grid-2">
                <label className="ui-field">
                  <span className="ui-field-label">{t("common.endpoint")}</span>
                  <input
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder="1.2.3.4:51820"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className="ui-field">
                  <span className="ui-field-label">{t("exits.address")}</span>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              </div>
              <label className="ui-field">
                <span className="ui-field-label">{t("exits.pub")}</span>
                <input
                  value={peerPub}
                  onChange={(e) => setPeerPub(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label className="ui-field">
                <span className="ui-field-label exit-conn-label-row">
                  <span>{t("exit.private_key")}</span>
                  <button type="button" className="linkish" onClick={() => void onGenerate()}>
                    {t("exits.gen_keys")}
                  </button>
                </span>
                <textarea
                  rows={2}
                  value={privKey}
                  onChange={(e) => setPrivKey(e.target.value)}
                  placeholder={hasPriv ? t("exit.key_kept") : ""}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            </div>
          ) : null}

          {tab === "obf" && showObf ? (
            <ExitObfuscationFields
              values={obfuscation}
              onChange={setObfuscation}
              onError={setError}
              disabled={busy}
              compact
            />
          ) : null}

          {tab === "ssh" ? (
            <div className="exit-conn-fields">
              {!isAwg ? <p className="hint">{t("exit.vless_keys_hint")}</p> : null}
              <p className="hint exit-conn-ssh-hint">{t("exit.ssh_access_hint")}</p>
              <div className="exit-conn-grid">
                <label className="ui-field">
                  <span className="ui-field-label">{t("exit.ssh_host")}</span>
                  <input
                    value={sshHost}
                    onChange={(e) => setSshHost(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <label className="ui-field">
                  <span className="ui-field-label">{t("common.port")}</span>
                  <input
                    value={sshPort}
                    onChange={(e) => setSshPort(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <label className="ui-field">
                  <span className="ui-field-label">{t("exit.ssh_user")}</span>
                  <input
                    value={sshUser}
                    onChange={(e) => setSshUser(e.target.value)}
                    autoComplete="off"
                  />
                </label>
              </div>
              <label className="ui-field">
                <span className="ui-field-label">{t("exit.auth")}</span>
                <select
                  className="ui-select"
                  value={sshAuthMode}
                  onChange={(e) =>
                    setSshAuthMode(e.target.value === "password" ? "password" : "key")
                  }
                  disabled={busy}
                >
                  <option value="key">{t("exit.auth_key")}</option>
                  <option value="password">{t("exit.auth_password")}</option>
                </select>
              </label>
              {sshAuthMode === "key" ? (
                <label className="ui-field">
                  <span className="ui-field-label">{t("exit.ssh_priv")}</span>
                  <textarea
                    rows={3}
                    value={sshKey}
                    onChange={(e) => setSshKey(e.target.value)}
                    placeholder={hasSshKey ? t("exit.key_kept") : "-----BEGIN OPENSSH PRIVATE KEY-----"}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              ) : (
                <label className="ui-field">
                  <span className="ui-field-label">{t("exit.ssh_password")}</span>
                  <input
                    type="password"
                    value={sshPassword}
                    onChange={(e) => setSshPassword(e.target.value)}
                    placeholder={hasSshPassword ? t("exit.password_kept") : "••••••••"}
                    autoComplete="new-password"
                  />
                </label>
              )}
            </div>
          ) : null}
        </div>

        {error ? <p className="hint health-exit-err">{error}</p> : null}
      </div>
    </Modal>
  );
}
