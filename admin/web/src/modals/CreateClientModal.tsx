/** Модалка создания клиента: тип туннеля и имя. */

import { useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { ProtoCfg } from "../tabs/clients/facets";
import { withBusy } from "../ui/busy";
import { Modal } from "../ui/Modal";
import type { ClientConfigData } from "./ClientConfigModal";

type Props = {
  cfg: (key: string) => ProtoCfg;
  onCreated: (data: ClientConfigData, name: string) => void;
  onClose: () => void;
};

const TYPES = [
  { value: "amnezia", proto: "amnezia", label: "AmneziaWG", off: "clients.enable_awg_first_settings" },
  { value: "wireguard", proto: "wireguard", label: "WireGuard", off: "clients.enable_wg_first_settings" },
  { value: "vless", proto: "vless_reality", label: "VLESS", off: "clients.enable_vless_first_settings" },
] as const;

export function CreateClientModal({ cfg, onCreated, onClose }: Props) {
  const opts = TYPES.filter((o) => cfg(o.proto).enabled);
  const [type, setType] = useState<string>(opts[0]?.value || "");
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubmit = () => {
    const clean = name.trim();
    if (!clean) {
      setError(t("err.client_name_required"));
      return;
    }
    const picked = TYPES.find((o) => o.value === type);
    if (!picked || !cfg(picked.proto).enabled) {
      setError(picked ? t(picked.off) : t("clients.enable_proto_first"));
      return;
    }
    setError("");
    withBusy(busy, setBusy, async () => {
      const data = (await api("/api/amnezia/clients", {
        method: "POST",
        body: JSON.stringify({
          name: clean,
          tunnel_type: type,
          allow_share: type === "vless" && share,
        }),
      })) as ClientConfigData | null;
      if (!data) return;
      if (!data.ok) {
        setError(data.message || data.error || t("clients.create_failed"));
        return;
      }
      onCreated(data, clean);
    }).catch((err) => setError(String(err instanceof Error ? err.message : err)));
  };

  return (
    <Modal
      id="create-client-modal"
      title={t("clients.new")}
      cardClass="create-client-card"
      onClose={onClose}
      footer={
        <button
          type="button"
          className={`primary${busy ? " is-saving" : ""}`}
          disabled={busy || !opts.length}
          onClick={onSubmit}
        >
          {t("common.create")}
        </button>
      }
    >
      <div className="create-client-body">
        <p className="hint create-client-hint">
          {opts.length ? t("clients.ports_hint") : t("clients.enable_proto_first")}
        </p>
        <fieldset className="create-client-tunnel">
          <legend>{t("clients.tunnel_type")}</legend>
          {opts.map((o) => (
            <label key={o.value} className="create-client-tunnel-option">
              <input
                type="radio"
                name="create-client-tunnel"
                value={o.value}
                checked={type === o.value}
                onChange={() => setType(o.value)}
              />
              <span>{`${o.label} :${cfg(o.proto).listen_port || "—"}`}</span>
            </label>
          ))}
          {type === "vless" ? (
            <label className="create-client-tunnel-option create-client-share">
              <input
                type="checkbox"
                checked={share}
                onChange={(e) => setShare(e.target.checked)}
              />
              <span>{t("clients.allow_share")}</span>
            </label>
          ) : null}
        </fieldset>
        <label className="create-client-label" htmlFor="create-client-name">
          {t("clients.name")}
        </label>
        <input
          type="text"
          id="create-client-name"
          className="create-client-input"
          placeholder={t("clients.alias_ph")}
          autoComplete="off"
          maxLength={64}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
        />
        {error ? (
          <p className="error create-client-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
