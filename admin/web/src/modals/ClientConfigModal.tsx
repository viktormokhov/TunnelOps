/** Конфиг клиента: QR по кускам, vpn:// и .conf, Reality, перевыпуск. */

import { useEffect, useRef, useState } from "react";

import { api } from "../api";
import { formatBytes } from "../format";
import { t } from "../i18n";
import { useShell, type ProtocolsMap } from "../shell/ShellContext";
import { withBusy } from "../ui/busy";
import { confirmDialog } from "../ui/confirmDialog";
import { Modal } from "../ui/Modal";
import { SniCombo } from "../ui/SniCombo";

export type ClientConfigData = {
  ok?: boolean;
  error?: string;
  message?: string;
  client_id?: string;
  client_name?: string;
  vpn_ip?: string;
  uri?: string;
  uuid?: string;
  tunnel_type?: string;
  allow_share?: boolean;
  vpn_link?: string;
  native_config?: string;
  qr_codes?: { index: number; total?: number; png: string }[];
  qr_png?: string;
  public_key?: string;
  client_public_key?: string;
  pubkey?: string;
  short_id?: string;
  endpoint_host?: string;
  listen_port?: number | string;
  server_name?: string;
  dest?: string;
};

type Format = "vpn" | "vpn-link" | "native";

type Props = {
  clientId: string;
  name: string;
  initial?: ClientConfigData;
  onChanged: () => void;
  onClose: () => void;
};

const POLL_MS = 700;
const POLL_LIMIT_MS = 90_000;

function errText(err: unknown): string {
  return String(err instanceof Error ? err.message : err);
}

export function ClientConfigModal({ clientId, name, initial, onChanged, onClose }: Props) {
  const { setProtocols, showError } = useShell();
  const [cid, setCid] = useState(clientId);
  const [data, setData] = useState<ClientConfigData | null>(initial || null);
  const [loading, setLoading] = useState(!initial);
  const [format, setFormat] = useState<Format>(initial?.vpn_link ? "vpn" : "native");
  const [qrIdx, setQrIdx] = useState(0);
  const [sni, setSni] = useState(initial?.server_name || "www.vk.com");
  const [dest, setDest] = useState(initial?.dest || "");
  const [realityStatus, setRealityStatus] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const apply = (next: ClientConfigData | null) => {
    setData(next);
    const wg = next?.tunnel_type === "wireguard";
    const hasQr = !!(next?.qr_png || next?.qr_codes?.length);
    setFormat(next?.vpn_link || (wg && hasQr) ? "vpn" : "native");
    setQrIdx(0);
    setSni(next?.server_name || "www.vk.com");
    setDest(next?.dest || (next?.server_name ? `${next.server_name}:443` : ""));
  };

  const fetchConfig = async (id: string): Promise<ClientConfigData | null> => {
    const res = (await api("/api/amnezia/clients/config", {
      method: "POST",
      body: JSON.stringify({ client_id: id }),
    })) as ClientConfigData | null;
    return res?.ok === false && res.error === "no_stored_key" ? null : res;
  };

  useEffect(() => {
    if (initial) return;
    let cancelled = false;
    fetchConfig(clientId)
      .then((res) => {
        if (cancelled) return;
        apply(res);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        showError(`${t("config.load_error")}${errText(err)}`);
        onClose();
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const isWg = data?.tunnel_type === "wireguard";
  const isVless = data?.tunnel_type === "vless";
  const codes = data?.qr_codes?.length
    ? data.qr_codes
    : data?.qr_png
      ? [{ index: 0, total: 1, png: data.qr_png }]
      : [];
  const hasQr = codes.length > 0;
  let fmt: Format = format;
  if (isWg && fmt === "vpn-link") fmt = hasQr ? "vpn" : "native";
  if (fmt === "vpn" && !data?.vpn_link && !hasQr) fmt = data?.native_config ? "native" : "vpn";
  if (fmt === "vpn-link" && !data?.vpn_link) fmt = hasQr ? "vpn" : "native";
  const text =
    fmt === "native"
      ? data?.native_config || data?.vpn_link || ""
      : data?.vpn_link || data?.native_config || "";
  const qr = codes[qrIdx] || codes[0];
  const qrTotal = qr?.total || codes.length;
  const key = data?.public_key || data?.client_public_key || data?.pubkey || "";
  const keyText = key ? `${key}${data?.short_id ? ` · sid ${data.short_id}` : ""}` : "—";
  const ipText =
    data?.vpn_ip ||
    (isVless ? `${data?.endpoint_host || "—"}:${data?.listen_port || ""}` : "—");

  const onCopy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      textRef.current?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const onReissue = async () => {
    const label = name || t("common.client_lower");
    await confirmDialog(`${t("clients.reissue_prefix")}${label}${t("clients.reissue_suffix")}`, {
      danger: true,
      run: async () => {
        try {
          const res = (await api("/api/amnezia/clients/reissue", {
            method: "POST",
            body: JSON.stringify({ client_id: cid }),
          })) as ClientConfigData | null;
          if (!res) throw new Error(t("common.error"));
          if (res.client_id) setCid(res.client_id);
          apply(res);
          onChanged();
        } catch (err) {
          showError(errText(err));
          throw err;
        }
      },
    });
  };

  const onSaveReality = () => {
    const serverName = sni.trim();
    if (!serverName) {
      setRealityStatus(t("err.reality_sni", { name: "" }));
      return;
    }
    withBusy(busy, setBusy, async () => {
      setRealityStatus(t("common.applying"));
      const res = (await api("/api/settings/protocols", {
        method: "PUT",
        body: JSON.stringify({
          vless_reality: { server_name: serverName, dest: dest.trim() || `${serverName}:443` },
        }),
      })) as { protocols?: ProtocolsMap; job_id?: string } | null;
      if (res?.protocols) setProtocols(res.protocols);
      if (res?.job_id) {
        const deadline = Date.now() + POLL_LIMIT_MS;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, POLL_MS));
          const job = (await api(
            `/api/settings/protocols/jobs/${encodeURIComponent(res.job_id)}`,
          )) as { status?: string } | null;
          if (!job || job.status === "running" || job.status === "pending") continue;
          if (job.status === "error") throw new Error(t("proto.apply_failed"));
          break;
        }
      }
      const fresh = await fetchConfig(cid);
      if (fresh) apply(fresh);
      setRealityStatus(t("proto.reality_saved"));
    }).catch((err) => setRealityStatus(errText(err)));
  };

  const segment = (id: Format, icon: string, label: string, hidden = false) =>
    hidden ? null : (
      <button
        type="button"
        className={`client-config-segment${fmt === id ? " active" : ""}`}
        role="tab"
        aria-selected={fmt === id}
        onClick={() => setFormat(id)}
      >
        <span className="client-config-segment-icon" aria-hidden="true">
          {icon}
        </span>
        {label}
      </button>
    );

  return (
    <Modal
      id="client-config-modal"
      title={name || t("clients.config")}
      cardClass="modal-card-wide client-config-card"
      onClose={onClose}
      footer={
        data && text && fmt !== "vpn" ? (
          <button
            type="button"
            className={`primary${copied ? " client-config-copy-done" : ""}`}
            onClick={() => void onCopy()}
          >
            {copied
              ? t("common.copied")
              : fmt === "vpn-link"
                ? t("config.copy_vpn")
                : t("config.copy_conf")}
          </button>
        ) : undefined
      }
    >
      <div className="client-config-body">
        {loading ? (
          <p className="hint">{t("config.loading")}</p>
        ) : !data || !text ? (
          <div className="client-config-unavailable">
            <div className="client-config-unavailable-icon" aria-hidden="true">
              ⚠
            </div>
            <div className="client-config-unavailable-text">
              <strong>{t("clients.key_missing_ui")}</strong>
              <p className="hint">{t("clients.amnezia_reissue_hint")}</p>
              <button
                type="button"
                className="secondary client-config-reissue"
                disabled={busy}
                onClick={() => void onReissue()}
              >
                {t("common.reissue")}
              </button>
            </div>
          </div>
        ) : (
          <div className="client-config-available">
            <div className="client-config-meta">
              <div className="client-config-meta-chip">
                <span className="client-config-meta-label">VPN IP</span>
                <span className="client-config-meta-value">{ipText}</span>
              </div>
              <button
                type="button"
                className="secondary client-config-reissue"
                disabled={busy}
                onClick={() => void onReissue()}
              >
                {t("common.reissue")}
              </button>
              <div className="client-config-meta-chip client-config-meta-chip-wide">
                <span className="client-config-meta-label">{t("clients.pubkey")}</span>
                <span className="client-config-meta-value mono" title={keyText}>
                  {keyText}
                </span>
              </div>
            </div>

            {isVless ? (
              <div className="client-config-reality-wrap">
                <p className="hint">{t("proto.reality_shared_hint")}</p>
                <div className="client-config-reality-grid">
                  <label className="ui-field">
                    <span className="ui-field-label">SNI / server_name</span>
                    <SniCombo
                      value={sni}
                      onChange={setSni}
                      onPick={(host) => setDest(`${host}:443`)}
                    />
                  </label>
                  <label className="ui-field">
                    <span className="ui-field-label">
                      Reality dest{" "}
                      <span className="hint-inline">{t("exit.dest_hint")}</span>
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={dest}
                      onChange={(e) => setDest(e.target.value)}
                    />
                  </label>
                  <div className="client-config-reality-actions">
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={onSaveReality}
                    >
                      {t("proto.save_reality")}
                    </button>
                    <span className="hint">{realityStatus}</span>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="client-config-segments" role="tablist" aria-label={t("config.format")}>
              {segment("vpn", "▣", t("config.qr"), !hasQr)}
              {segment("vpn-link", "⛓", "vpn://", isWg || !data.vpn_link)}
              {segment("native", "⌁", t("config.conf_file"))}
            </div>

            {fmt === "vpn" ? (
              <div className="client-config-pane">
                {qr ? (
                  <div className="client-config-qr-wrap">
                    {qrTotal > 1 ? (
                      <div className="client-config-qr-toolbar">
                        <div className="client-config-qr-toolbar-actions">
                          <div className="client-config-qr-nav">
                            <button
                              type="button"
                              className="client-config-qr-nav-btn"
                              aria-label={t("config.qr_prev")}
                              disabled={qrIdx <= 0}
                              onClick={() => setQrIdx(qrIdx - 1)}
                            >
                              ‹
                            </button>
                            <span>{`QR ${qrIdx + 1}${t("common.of")}${qrTotal}`}</span>
                            <button
                              type="button"
                              className="client-config-qr-nav-btn"
                              aria-label={t("config.qr_next")}
                              disabled={qrIdx >= qrTotal - 1}
                              onClick={() => setQrIdx(qrIdx + 1)}
                            >
                              ›
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                    <div className="client-config-qr-frame">
                      <div className="client-config-qr" aria-label={t("config.qr_amnezia")}>
                        <img
                          src={`data:image/png;base64,${qr.png}`}
                          alt={`QR ${qrIdx + 1}/${qrTotal}`}
                          width={320}
                          height={320}
                          decoding="async"
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className={`client-config-code-panel is-${fmt === "native" ? "native-conf" : "vpn-link"}`}>
                <div className="client-config-code-head">
                  <span>
                    {fmt === "native"
                      ? isWg
                        ? t("config.wg_conf")
                        : t("config.conf_file")
                      : t("config.vpn_link")}
                  </span>
                  <span className="client-config-code-meta">
                    {formatBytes(new TextEncoder().encode(text).length)}
                  </span>
                </div>
                <textarea
                  ref={textRef}
                  className={`client-config-text is-${fmt === "native" ? "native-conf" : "vpn-link"}`}
                  readOnly
                  spellCheck={false}
                  aria-label={t("config.text")}
                  value={text}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
