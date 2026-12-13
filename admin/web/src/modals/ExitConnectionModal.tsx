/** Правка ключей туннеля / SSH для exit-ноды. */

import { useEffect, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { ExitRow } from "../routing/types";
import { Modal } from "../ui/Modal";
import { withBusy } from "../ui/busy";

type Props = {
  open: boolean;
  exit: ExitRow | null;
  onClose: () => void;
  onSaved: () => void;
};

export function ExitConnectionModal({ open, exit, onClose, onSaved }: Props) {
  const [endpoint, setEndpoint] = useState("");
  const [peerPub, setPeerPub] = useState("");
  const [privKey, setPrivKey] = useState("");
  const [address, setAddress] = useState("10.77.0.2/32");
  const [sshHost, setSshHost] = useState("");
  const [sshPort, setSshPort] = useState("22");
  const [sshUser, setSshUser] = useState("root");
  const [sshKey, setSshKey] = useState("");
  const [hasPriv, setHasPriv] = useState(false);
  const [hasSsh, setHasSsh] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const proto = String(exit?.protocol || "awg").toLowerCase();
  const isAwg = proto === "awg" || proto === "wireguard";

  useEffect(() => {
    if (!open || !exit) return;
    setError("");
    setPrivKey("");
    setSshKey("");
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
          } | null;
          ssh?: {
            ssh_host?: string;
            ssh_port?: number | string;
            ssh_user?: string;
            has_key?: boolean;
          } | null;
          has_private_key?: boolean;
        } | null;
        const tun = data?.tunnel || exit.tunnel || {};
        setEndpoint(String(tun.endpoint || ""));
        setPeerPub(String(tun.peer_public_key || ""));
        setAddress(String(tun.address || "10.77.0.2/32"));
        setHasPriv(Boolean(data?.has_private_key || tun.private_key));
        const ssh = data?.ssh || {};
        setSshHost(String(ssh.ssh_host || ""));
        setSshPort(String(ssh.ssh_port || 22));
        setSshUser(String(ssh.ssh_user || "root"));
        setHasSsh(Boolean(ssh.has_key));
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      }
    })();
  }, [open, exit]);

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
        const tunnel: Record<string, string> = {
          endpoint: endpoint.trim(),
          peer_public_key: peerPub.trim(),
          address: address.trim() || "10.77.0.2/32",
        };
        if (privKey.trim()) tunnel.private_key = privKey.trim();
        body.tunnel = tunnel;
      }
      body.ssh = {
        ssh_host: sshHost.trim(),
        ssh_port: Number(sshPort || 22),
        ssh_user: sshUser.trim() || "root",
        ...(sshKey.trim() ? { ssh_private_key: sshKey.trim() } : {}),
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

  return (
    <Modal
      id="exit-connection-modal"
      title={`${t("exit.connection_title")} · ${exit.label || exit.id}`}
      onClose={onClose}
      cardClass="modal-card-wide exit-conn-modal"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={onSubmit}
          >
            {t("common.save")}
          </button>
        </>
      }
    >
      <div className="modal-body exit-conn-body">
        {isAwg ? (
          <fieldset className="exit-conn-fieldset">
            <legend>{t("exit.tunnel_keys")}</legend>
            <div className="exit-conn-fields">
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
                <span className="ui-field-label">{t("exits.pub")}</span>
                <input
                  value={peerPub}
                  onChange={(e) => setPeerPub(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label className="ui-field">
                <span className="ui-field-label">{t("exit.private_key")}</span>
                <textarea
                  rows={2}
                  value={privKey}
                  onChange={(e) => setPrivKey(e.target.value)}
                  placeholder={hasPriv ? t("exit.key_kept") : ""}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <div className="exit-conn-actions">
                <button type="button" onClick={() => void onGenerate()}>
                  {t("exits.gen_keys")}
                </button>
                <label className="ui-field exit-conn-address">
                  <span className="ui-field-label">{t("exits.address")}</span>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              </div>
            </div>
          </fieldset>
        ) : (
          <p className="hint">{t("exit.vless_keys_hint")}</p>
        )}

        <fieldset className="exit-conn-fieldset">
          <legend>{t("exit.ssh_access")}</legend>
          <p className="hint exit-conn-ssh-hint">{t("exit.ssh_access_hint")}</p>
          <div className="exit-conn-fields">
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
              <span className="ui-field-label">{t("exit.ssh_private_key")}</span>
              <textarea
                rows={2}
                value={sshKey}
                onChange={(e) => setSshKey(e.target.value)}
                placeholder={hasSsh ? t("exit.key_kept") : ""}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          </div>
        </fieldset>
        {error ? <p className="hint health-exit-err">{error}</p> : null}
      </div>
    </Modal>
  );
}
