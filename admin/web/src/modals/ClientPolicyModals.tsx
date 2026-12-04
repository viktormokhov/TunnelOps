/** Модалки политик клиента: блокировки nDPI, блок сайтов, лимит скорости. */

import { useEffect, useRef, useState } from "react";

import { t } from "../i18n";
import { useShell } from "../shell/ShellContext";
import type { ClientsSnapshot, RateLimitDraft } from "../tabs/clients/types";
import { Modal } from "../ui/Modal";

const CATEGORY_TO_NDPI: Record<string, string> = {
  bittorrent: "bittorrent",
  edonkey: "edonkey",
  direct_connect: "directconnect",
  quic: "quic",
  tor: "tor",
};

const RATE_PRESETS = [10, 50, 100, 500];
const RATE_STEP = 10;
const RATE_MAX = 10000;
const DOMAIN_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

type Base = {
  name: string;
  policyKey: string;
  onClose: () => void;
};

function subtitle(name: string, key: string): string {
  return key ? `${name} · ${key}` : name;
}

export function BlockModal({
  snap,
  name,
  policyKey,
  initial,
  onApply,
  onClose,
}: Base & {
  snap: ClientsSnapshot;
  initial: Set<string>;
  onApply: (next: Set<string>) => void;
}) {
  const [sel, setSel] = useState(() => new Set(initial));
  const [query, setQuery] = useState("");
  const allRef = useRef<HTMLInputElement>(null);
  const catalog = snap.ndpi_catalog || [];
  const needle = query.trim().toLowerCase();
  const shown = catalog.filter(
    (p) => !needle || p.id.includes(needle) || (p.label || "").toLowerCase().includes(needle),
  );
  const picked = catalog.filter((p) => sel.has(p.id)).length;

  useEffect(() => {
    if (allRef.current) {
      allRef.current.indeterminate = picked > 0 && picked < catalog.length;
    }
  }, [picked, catalog.length]);

  const toggle = (id: string, on: boolean) =>
    setSel((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Modal
      id="block-modal"
      title={t("blocks.title")}
      subtitle={subtitle(name, policyKey)}
      onClose={onClose}
      footer={
        <>
          <span className="hint">{`${t("common.selected")}${sel.size}`}</span>
          <button type="button" className="primary" onClick={() => onApply(sel)}>
            {t("common.done")}
          </button>
        </>
      }
    >
      {snap.block_catalog?.length ? (
        <div className="block-presets">
          {snap.block_catalog.map((cat) => {
            const proto = CATEGORY_TO_NDPI[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                className="preset-chip"
                disabled={!proto}
                onClick={() => proto && toggle(proto, true)}
              >
                {cat.label || cat.id}
              </button>
            );
          })}
        </div>
      ) : null}
      <input
        type="search"
        className="modal-search"
        placeholder={t("blocks.search_ph")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <label className="block-all-toggle">
        <input
          ref={allRef}
          type="checkbox"
          className="ui-toggle"
          checked={catalog.length > 0 && picked === catalog.length}
          onChange={(e) =>
            setSel(e.target.checked ? new Set(catalog.map((p) => p.id)) : new Set())
          }
        />
        <span className="toggle-ui" />
        <span>{t("blocks.block_all")}</span>
        <span className="hint block-all-hint">{t("blocks.whole_catalog")}</span>
      </label>
      <div className="block-protocol-grid">
        {shown.length ? (
          shown.map((proto) => (
            <label key={proto.id} className="proto-toggle">
              <input
                type="checkbox"
                className="ui-toggle proto-check"
                checked={sel.has(proto.id)}
                onChange={(e) => toggle(proto.id, e.target.checked)}
              />
              <span className="toggle-ui" />
              <span className="proto-label" title={proto.id}>
                {proto.label || proto.id}
              </span>
            </label>
          ))
        ) : (
          <p className="muted">{t("common.nothing_found")}</p>
        )}
      </div>
    </Modal>
  );
}

function normalizeSiteDomain(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s || s.startsWith("#") || /\s|\/|:/.test(s)) return null;
  const host = s.replace(/^\.+/, "");
  if (!DOMAIN_RE.test(host)) return null;
  return s.startsWith(".") ? `.${host}` : host;
}

export function SiteBlockModal({
  name,
  policyKey,
  initial,
  onApply,
  onClose,
}: Base & {
  initial: string[];
  onApply: (next: string[]) => void;
}) {
  const { showError } = useShell();
  const [list, setList] = useState(() => [...initial].sort());
  const [input, setInput] = useState("");

  const add = () => {
    const dom = normalizeSiteDomain(input);
    if (!dom) {
      showError(t("err.bad_domain_example"));
      return;
    }
    setInput("");
    if (!list.includes(dom)) setList([...list, dom].sort());
  };

  return (
    <Modal
      id="site-block-modal"
      title={t("blocks.site_title")}
      subtitle={subtitle(name, policyKey)}
      onClose={onClose}
      footer={
        <>
          <span className="hint">{`${t("geo.count_prefix")}${list.length}`}</span>
          <button type="button" className="primary" onClick={() => onApply(list)}>
            {t("common.done")}
          </button>
        </>
      }
    >
      <p
        className="hint site-block-syntax-hint"
        dangerouslySetInnerHTML={{ __html: t("sites.syntax") }}
      />
      <div className="site-block-form">
        <input
          type="text"
          className="modal-search"
          placeholder={t("sites.domain_ph")}
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
          }}
        />
        <button type="button" className="primary" onClick={add}>
          {t("common.add")}
        </button>
      </div>
      <ul className="site-block-list">
        {list.length ? (
          list.map((dom) => (
            <li key={dom} className="site-block-item">
              <code>{dom}</code>
              <button
                type="button"
                className="site-block-remove"
                title={t("common.delete")}
                onClick={() => setList(list.filter((d) => d !== dom))}
              >
                🗑️
              </button>
            </li>
          ))
        ) : (
          <li className="hint">{t("common.list_empty")}</li>
        )}
      </ul>
    </Modal>
  );
}

type Field = keyof RateLimitDraft;

export function RateLimitModal({
  name,
  policyKey,
  initial,
  isVless,
  onApply,
  onClose,
}: Base & {
  initial: RateLimitDraft;
  isVless: boolean;
  onApply: (next: RateLimitDraft) => void;
}) {
  const [lim, setLim] = useState<RateLimitDraft>({ ...initial });

  const put = (field: Field, raw: string) => {
    const s = raw.trim();
    if (!s) return setLim((p) => ({ ...p, [field]: "" }));
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) return;
    setLim((p) => ({ ...p, [field]: Math.min(RATE_MAX, Math.round(n)) }));
  };

  const step = (field: Field, delta: number) =>
    setLim((p) => ({
      ...p,
      [field]: Math.min(RATE_MAX, Math.max(1, (Number(p[field]) || 0) + delta)),
    }));

  const row = (field: Field, dir: "down" | "up", title: string) => {
    const val = lim[field];
    return (
      <div className={`rate-limit-row${val !== "" ? " is-active" : ""}`}>
        <span className={`rate-dir rate-dir-${dir}`} title={title}>
          {dir === "down" ? "↓" : "↑"}
        </span>
        <div className="rate-stepper">
          <button type="button" className="rate-step-btn" onClick={() => step(field, -RATE_STEP)}>
            −
          </button>
          <input
            type="number"
            className="rate-value-input"
            min={1}
            max={RATE_MAX}
            step={1}
            placeholder="∞"
            value={val}
            onChange={(e) => put(field, e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              step(field, e.key === "ArrowUp" ? RATE_STEP : -RATE_STEP);
            }}
          />
          <button type="button" className="rate-step-btn" onClick={() => step(field, RATE_STEP)}>
            +
          </button>
        </div>
        <span className="rate-unit">Mbit/s</span>
        <div className="rate-inline-presets">
          {RATE_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className="rate-preset-chip"
              onClick={() => put(field, String(p))}
            >
              {p}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <Modal
      id="rate-limit-modal"
      title={t("clients.rate_limit")}
      subtitle={subtitle(name, policyKey)}
      onClose={onClose}
      footer={
        <>
          <span className="hint">{t("common.apply_later")}</span>
          <button
            type="button"
            className="primary"
            onClick={() => (isVless ? onClose() : onApply(lim))}
          >
            {t("common.done")}
          </button>
        </>
      }
    >
      <div className="rate-limit-modal-body">
        {isVless ? (
          <p className="hint">{t("clients.vless_no_rate")}</p>
        ) : (
          <div
            className={`rate-limit-widget${lim.download_mbit || lim.upload_mbit ? " is-limited" : ""}`}
          >
            {row("download_mbit", "down", t("s.432222dc88"))}
            {row("upload_mbit", "up", t("s.b62739c86d"))}
            <button
              type="button"
              className="rate-clear-btn"
              onClick={() => setLim({ download_mbit: "", upload_mbit: "" })}
            >
              {t("common.reset")}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
