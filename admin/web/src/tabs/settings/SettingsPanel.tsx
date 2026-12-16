/** Вкладка «Настройки». */

import { useEffect, useState, type FormEvent } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { useShell, type ProtocolsMap } from "../../shell/ShellContext";
import { Modal } from "../../ui/Modal";
import { withBusy } from "../../ui/busy";
import { confirmDialog } from "../../ui/confirmDialog";
import {
  PROTOCOL_META,
  PROTOCOL_ORDER,
  protocolDesc,
  type ProtocolId,
} from "./protocolMeta";

type TelegramNotify = {
  exit_tunnel: boolean;
  exit_host: boolean;
  enter_health: boolean;
  updates_available: boolean;
  job_failed: boolean;
  client_online: boolean;
};

const TELEGRAM_NOTIFY_KEYS: (keyof TelegramNotify)[] = [
  "exit_tunnel",
  "exit_host",
  "enter_health",
  "updates_available",
  "job_failed",
  "client_online",
];

const DEFAULT_TELEGRAM_NOTIFY: TelegramNotify = {
  exit_tunnel: true,
  exit_host: true,
  enter_health: true,
  updates_available: true,
  job_failed: true,
  client_online: false,
};

type AccessPolicy = {
  lans?: { gateway?: string; cidr?: string; allow?: string[] }[];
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
  const { protocols, routing, setRouting } = useShell();

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.settings")}</h2>
      </div>
      <div className="settings-grid">
        <ProtocolsTile
          protocols={protocols}
          hint={protocolsHint}
          onOpen={onOpenProtocol}
        />
        <AccessTile routing={routing} setRouting={setRouting} />
        <LlmTile />
        <TelegramTile />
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
  routing,
  setRouting,
}: {
  routing: ReturnType<typeof useShell>["routing"];
  setRouting: ReturnType<typeof useShell>["setRouting"];
}) {
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [status, setStatus] = useState("");
  const [statusOk, setStatusOk] = useState<boolean | null>(null);
  const [peer, setPeer] = useState(true);
  const [failClosed, setFailClosed] = useState(true);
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
    const admN = (policy.admin_ips || []).length;
    return t("settings.admins", { n: admN }) + (admN ? "" : t("settings.admins_empty"));
  })();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.saving"));
      setStatusOk(null);
      const data = (await api("/api/settings/access-policy", {
        method: "PUT",
        body: JSON.stringify({ peer_isolation: peer }),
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
          exit_flags: routing.exit_flags || {},
          domain_routes: routing.domain_routes || [],
          ip_cidr_routes: routing.ip_cidr_routes || [],
          custom_exits: routing.custom_exits || [],
          fail_closed: want,
          dpi_bypass: routing.dpi_bypass || {},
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
          <p className="settings-tile-desc">{t("settings.access_nolan")}</p>
        </div>
      </header>
      <form className="settings-form" onSubmit={onSubmit}>
        <label className="client-detail-all-traffic settings-toggle-row" htmlFor="access-peer-isolation">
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
        <label className="client-detail-all-traffic settings-toggle-row" htmlFor="routing-fail-closed">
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
        <p className="hint settings-hint-tight">{t("settings.fail_closed_hint")}</p>
        <p className="hint settings-hint-meta">{hint}</p>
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
    <article
      className="settings-tile settings-tile-compact settings-tile-wide"
      aria-labelledby="settings-llm-title"
    >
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

function TelegramTile() {
  const [enabled, setEnabled] = useState(false);
  const [token, setToken] = useState("");
  const [tokenHint, setTokenHint] = useState("");
  const [chatIds, setChatIds] = useState<string[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [notify, setNotify] = useState<TelegramNotify>(DEFAULT_TELEGRAM_NOTIFY);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [pairCode, setPairCode] = useState("");
  const [pairExpires, setPairExpires] = useState(0);

  const load = async () => {
    const data = (await api("/api/settings/telegram")) as {
      enabled?: boolean;
      bot_token_configured?: boolean;
      chat_ids?: string[];
      notify?: Partial<TelegramNotify>;
      pairing_active?: boolean;
      pairing_expires_at?: number;
    } | null;
    if (!data) return;
    setEnabled(!!data.enabled);
    setTokenHint(
      data.bot_token_configured ? t("tg.token_set") : t("tg.token_missing"),
    );
    setChatIds(Array.isArray(data.chat_ids) ? data.chat_ids.map(String) : []);
    setNotify({ ...DEFAULT_TELEGRAM_NOTIFY, ...(data.notify || {}) });
    if (data.pairing_active && data.pairing_expires_at) {
      setPairExpires(Number(data.pairing_expires_at) || 0);
    }
  };

  useEffect(() => {
    void load().catch((err) => {
      setStatus(err instanceof Error ? err.message : String(err));
    });
  }, []);

  async function save(
    extra: Record<string, unknown> = {},
    chats: string[] = chatIds,
  ) {
    const body: Record<string, unknown> = {
      enabled,
      notify,
      chat_ids: chats,
      ...extra,
    };
    if (token.trim()) body.bot_token = token.trim();
    setStatus(t("common.saving_alt"));
    const data = (await api("/api/settings/telegram", {
      method: "PUT",
      body: JSON.stringify(body),
    })) as {
      bot_token_configured?: boolean;
      chat_ids?: string[];
      notify?: Partial<TelegramNotify>;
      enabled?: boolean;
    } | null;
    setToken("");
    setStatus(t("common.saved"));
    if (!data) return;
    setEnabled(!!data.enabled);
    setTokenHint(
      data.bot_token_configured ? t("tg.token_set") : t("tg.token_missing"),
    );
    setChatIds(Array.isArray(data.chat_ids) ? data.chat_ids.map(String) : []);
    setNotify({ ...DEFAULT_TELEGRAM_NOTIFY, ...(data.notify || {}) });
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
      setStatus(t("tg.checking"));
      try {
        await save();
        const data = (await api("/api/settings/telegram/test", {
          method: "POST",
          body: "{}",
        })) as {
          ok?: boolean;
          bot?: string;
          sent?: number;
          hint?: string;
          error?: string;
          errors?: string[];
        } | null;
        if (!data) return;
        if (data.ok) {
          const bot = data.bot ? `@${data.bot}` : "";
          setStatus(
            t("tg.test_ok", {
              bot,
              n: data.sent ?? 0,
            }) + (data.hint ? ` · ${data.hint}` : ""),
          );
        } else {
          setStatus(
            t("common.error_mid") +
              (data.error || (data.errors || []).join("; ") || "unknown"),
          );
        }
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function onPair() {
    await withBusy(busy, setBusy, async () => {
      try {
        await save();
        const data = (await api("/api/settings/telegram/pairing", {
          method: "POST",
          body: "{}",
        })) as { code?: string; expires_at?: number } | null;
        if (!data?.code) {
          setStatus(t("common.error"));
          return;
        }
        setPairCode(data.code);
        setPairExpires(Number(data.expires_at) || 0);
        setStatus(t("tg.pair_ready"));
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function onAddChat() {
    const cid = chatDraft.trim();
    if (!cid || !/^-?\d+$/.test(cid)) {
      setStatus(t("tg.chats_invalid"));
      return;
    }
    if (chatIds.includes(cid)) {
      setChatDraft("");
      return;
    }
    const next = [...chatIds, cid];
    await withBusy(busy, setBusy, async () => {
      try {
        await save({}, next);
        setChatDraft("");
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  async function onRemoveChat(cid: string) {
    await withBusy(busy, setBusy, async () => {
      try {
        const data = (await api(
          `/api/settings/telegram/chats/${encodeURIComponent(cid)}`,
          { method: "DELETE" },
        )) as { chat_ids?: string[] } | null;
        setChatIds(
          Array.isArray(data?.chat_ids) ? data!.chat_ids!.map(String) : [],
        );
        setStatus(t("common.saved"));
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <>
      <article
        className="settings-tile settings-tile-compact settings-tile-wide tg-tile"
        aria-labelledby="settings-tg-title"
      >
        <header className="settings-tile-head">
          <span className="settings-tile-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path
                fill="currentColor"
                d="M9.9 16.2l-.3 4.2c.4 0 .6-.2.8-.4l1.9-1.8 3.9 2.9c.7.4 1.2.2 1.4-.7L21.8 5c.3-1.2-.4-1.7-1.2-1.4L3.3 10.1C2.1 10.6 2.1 11.3 3 11.6l4.4 1.4 10.2-6.4c.5-.3.9-.1.5.2L9.9 16.2z"
              />
            </svg>
          </span>
          <div>
            <h3 id="settings-tg-title">{t("tg.title")}</h3>
            <p className="settings-tile-desc">{t("tg.lead")}</p>
          </div>
        </header>
        <form className="settings-form tg-form" onSubmit={onSubmit}>
          <label
            className="client-detail-all-traffic settings-toggle-row tg-span"
            htmlFor="tg-enabled"
          >
            <input
              type="checkbox"
              id="tg-enabled"
              className="ui-toggle"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span className="toggle-ui" aria-hidden="true" />
            <span className="client-detail-all-traffic-text">{t("tg.enabled")}</span>
          </label>

          <div className="ui-field tg-span">
            <span className="ui-field-label">{t("tg.token")}</span>
            <div className="tg-inline-row">
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={t("tg.token_ph")}
                autoComplete="new-password"
              />
              <button
                type="button"
                className="settings-ghost-btn"
                disabled={busy}
                onClick={() => void onTest()}
              >
                {t("common.check")}
              </button>
              <button
                type="button"
                className="settings-ghost-btn"
                disabled={busy}
                onClick={() => void onPair()}
              >
                {t("tg.pair")}
              </button>
            </div>
            <span className="ui-field-hint">{tokenHint}</span>
          </div>

          {pairCode ? (
            <p className="hint tg-pair-code tg-span" role="status">
              {t("tg.pair_cmd", { code: pairCode })}
              {pairExpires
                ? ` · ${new Date(pairExpires * 1000).toLocaleTimeString()}`
                : ""}
            </p>
          ) : null}

          <div className="ui-field">
            <span className="ui-field-label">{t("tg.chats")}</span>
            <div className="tg-inline-row">
              <input
                type="text"
                inputMode="numeric"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder={t("tg.chats_ph")}
                autoComplete="off"
              />
              <button
                type="button"
                className="settings-ghost-btn"
                disabled={busy}
                onClick={() => void onAddChat()}
              >
                {t("tg.chats_add")}
              </button>
            </div>
            <span className="ui-field-hint">{t("tg.chats_hint")}</span>
          </div>

          <div className="tg-chats">
            <span className="ui-field-label">{t("tg.chats_list")}</span>
            {!chatIds.length ? (
              <p className="hint settings-hint-tight">{t("tg.chats_empty")}</p>
            ) : (
              <ul className="tg-chat-list">
                {chatIds.map((cid) => (
                  <li key={cid}>
                    <code>{cid}</code>
                    <button
                      type="button"
                      className="linkish"
                      disabled={busy}
                      onClick={() => void onRemoveChat(cid)}
                    >
                      {t("common.remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="settings-form-footer tg-span">
            <button type="submit" className="primary" disabled={busy}>
              {t("common.save")}
            </button>
            <button
              type="button"
              className="settings-ghost-btn"
              disabled={busy}
              onClick={() => setNotifyOpen(true)}
            >
              {t("tg.notify")}
            </button>
            <span className="hint tg-status" role="status">
              {status}
            </span>
          </div>
        </form>
      </article>

      {notifyOpen ? (
        <Modal
          id="tg-notify-modal"
          title={t("tg.notify_title")}
          onClose={() => setNotifyOpen(false)}
          cardClass="modal-card-wide"
          footer={
            <>
              <button type="button" onClick={() => setNotifyOpen(false)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => {
                  void withBusy(busy, setBusy, async () => {
                    try {
                      await save({ notify });
                      setNotifyOpen(false);
                    } catch (err) {
                      setStatus(err instanceof Error ? err.message : String(err));
                    }
                  });
                }}
              >
                {t("common.save")}
              </button>
            </>
          }
        >
          <div className="modal-body tg-notify-body">
            <p className="hint">{t("tg.notify_lead")}</p>
            <div className="tg-notify-list">
              {TELEGRAM_NOTIFY_KEYS.map((key) => (
                <label
                  key={key}
                  className="client-detail-all-traffic settings-toggle-row"
                  htmlFor={`tg-notify-${key}`}
                >
                  <input
                    type="checkbox"
                    id={`tg-notify-${key}`}
                    className="ui-toggle"
                    checked={!!notify[key]}
                    onChange={(e) =>
                      setNotify((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                  />
                  <span className="toggle-ui" aria-hidden="true" />
                  <span className="client-detail-all-traffic-text">
                    {t(`tg.notify_${key}`)}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </Modal>
      ) : null}
    </>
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
      if (!(await confirmDialog(t("backup.confirm"), { danger: true }))) return;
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
      className="settings-tile settings-tile-compact settings-tile-backup settings-tile-wide"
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
