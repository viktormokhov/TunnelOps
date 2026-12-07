/** Персональные маршруты клиента: пресеты и подбор по сайту. */

import { useEffect, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { RoutingSnapshot } from "../routing/types";
import { useShell } from "../shell/ShellContext";
import { exitInfo } from "../tabs/clients/facets";
import type { ClientRouteRow, ClientsSnapshot } from "../tabs/clients/types";
import { Modal } from "../ui/Modal";

type Preset = { id: string; label: string; domains?: string[]; cidrs?: string[] };

type Suggest = {
  seed: string;
  route: string;
  domains: string[];
  cidrs: string[];
  notes: string;
  warnings: string[];
  source: string;
  pickedDomains: Set<number>;
  pickedCidrs: Set<number>;
};

type Props = {
  snap: ClientsSnapshot;
  routing: RoutingSnapshot | null;
  policyKey: string;
  suggestKey: string;
  name: string;
  initial: ClientRouteRow[];
  onApply: (next: ClientRouteRow[]) => void;
  onClose: () => void;
};

const SOURCE_LABELS: Record<string, string> = { gather: "DNS", "gather+llm": "DNS + LLM" };

function Preview({ domains = [], cidrs = [] }: { domains?: string[]; cidrs?: string[] }) {
  if (!domains.length && !cidrs.length) {
    return <span className="hint">{t("common.no_data")}</span>;
  }
  const block = (label: string, items: string[]) =>
    items.length ? (
      <div className="route-preview-block">
        <span className="route-preview-label">{`${label} (${items.length})`}</span>
        <div className="route-preview-chips">
          {items.map((x) => (
            <code key={x} className="route-preview-chip">
              {x}
            </code>
          ))}
        </div>
      </div>
    ) : null;
  return (
    <>
      {block(t("common.domains"), domains)}
      {block("CIDR", cidrs)}
    </>
  );
}

function toggled(set: Set<number>, idx: number, on: boolean): Set<number> {
  const next = new Set(set);
  if (on) next.add(idx);
  else next.delete(idx);
  return next;
}

export function ClientRoutesModal({
  snap,
  routing,
  policyKey,
  suggestKey,
  name: _name,
  initial,
  onApply,
  onClose,
}: Props) {
  const { showError } = useShell();
  const [rows, setRows] = useState<ClientRouteRow[]>(() =>
    initial.map((r) => ({ ...r, domains: [...(r.domains || [])], cidrs: [...(r.cidrs || [])] })),
  );
  const [presets, setPresets] = useState<Preset[]>([]);
  const choices: { id: string; label: string }[] = snap.route_choices ||
    routing?.route_choices || [{ id: "direct", label: "Direct" }];
  const first = choices[0]?.id || "direct";
  const [presetId, setPresetId] = useState("");
  const [presetRoute, setPresetRoute] = useState(first);
  const [seed, setSeed] = useState("");
  const [seedRoute, setSeedRoute] = useState(first);
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/route-presets")
      .then((data) => setPresets((data as { presets?: Preset[] } | null)?.presets || []))
      .catch(() => setPresets([]));
  }, []);

  const label = (id: string) => exitInfo(snap, routing, id).label;
  const meta = presets.find((p) => p.id === presetId);

  const addPreset = () => {
    if (!meta) return;
    const pid = meta.id;
    const plabel = (meta.label || "").toLowerCase();
    setRows([
      ...rows.filter(
        (r) =>
          r.preset !== pid &&
          (r.label || "").toLowerCase() !== plabel,
      ),
      {
        vpn_ip: policyKey,
        preset: meta.id,
        label: meta.label,
        route: presetRoute,
        domains: [...(meta.domains || [])],
        cidrs: [...(meta.cidrs || [])],
      },
    ]);
  };

  const runSuggest = async () => {
    const text = seed.trim();
    if (!text || !suggestKey || busy) return;
    setBusy(true);
    try {
      const data = (await api(`/api/clients/${encodeURIComponent(suggestKey)}/route-suggest`, {
        method: "POST",
        body: JSON.stringify({ seed: text }),
      })) as {
        seed?: string;
        domains?: string[];
        cidrs?: string[];
        notes?: string;
        warnings?: string[];
        source?: string;
      } | null;
      if (!data) return;
      const domains = data.domains || [];
      const cidrs = data.cidrs || [];
      setSuggest({
        seed: data.seed || text,
        route: seedRoute,
        domains,
        cidrs,
        notes: (data.notes || "").trim(),
        warnings: (data.warnings || []).filter(Boolean),
        source: data.source || "",
        pickedDomains: new Set(domains.keys()),
        pickedCidrs: new Set(cidrs.keys()),
      });
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const confirmSuggest = () => {
    if (!suggest) return;
    const domains = suggest.domains.filter((_, i) => suggest.pickedDomains.has(i));
    const cidrs = suggest.cidrs.filter((_, i) => suggest.pickedCidrs.has(i));
    if (!domains.length && !cidrs.length) {
      showError(t("routes.need_one"));
      return;
    }
    const seedLabel = suggest.seed;
    setRows([
      ...rows.filter((r) => r.preset || (r.label || "").toLowerCase() !== seedLabel.toLowerCase()),
      { vpn_ip: policyKey, label: seedLabel, route: suggest.route, domains, cidrs },
    ]);
    setSuggest(null);
  };

  const routeSelect = (value: string, onChange: (v: string) => void) => (
    <select className="ui-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {choices.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label || c.id}
        </option>
      ))}
    </select>
  );

  const pickList = (
    kind: "pickedDomains" | "pickedCidrs",
    items: string[],
    empty: string,
  ) =>
    items.length && suggest ? (
      items.map((item, i) => (
        <label key={item} className="route-suggest-item">
          <input
            className="route-suggest-check"
            type="checkbox"
            checked={suggest[kind].has(i)}
            onChange={(e) =>
              setSuggest({ ...suggest, [kind]: toggled(suggest[kind], i, e.target.checked) })
            }
          />
          <span className="route-suggest-check-ui" aria-hidden="true" />
          <code>{item}</code>
        </label>
      ))
    ) : (
      <span className="hint">{empty}</span>
    );

  const sourceText = suggest ? SOURCE_LABELS[suggest.source] || suggest.source : "";

  return (
    <>
      <Modal
        id="client-routes-modal"
        title={t("nav.routes")}
        onClose={onClose}
        footer={
          <>
            <span className="hint">{`${t("routes.rules_prefix")}${rows.length}`}</span>
            <button type="button" className="primary" onClick={() => onApply(rows)}>
              {t("common.done")}
            </button>
          </>
        }
      >
        <div className="routes-form">
          <div className="modal-form-row routes-form-row">
            <select
              className="ui-select"
              value={presetId}
              onChange={(e) => setPresetId(e.target.value)}
            >
              <option value="">{`${t("common.preset")}…`}</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            {routeSelect(presetRoute, setPresetRoute)}
            <button type="button" className="primary" disabled={!meta} onClick={addPreset}>
              {t("common.preset")}
            </button>
          </div>
          <div className="route-preset-preview">
            {meta ? <Preview domains={meta.domains} cidrs={meta.cidrs} /> : null}
          </div>
          <div className="modal-form-row routes-form-row">
            <input
              type="text"
              className="modal-search"
              placeholder={t("routes.site_ph")}
              autoComplete="off"
              spellCheck={false}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runSuggest();
              }}
            />
            {routeSelect(seedRoute, setSeedRoute)}
            <button
              type="button"
              className={`primary${busy ? " is-saving" : ""}`}
              disabled={busy || !suggestKey}
              onClick={() => void runSuggest()}
            >
              {t("common.find")}
            </button>
          </div>
        </div>
        <ul className="site-block-list">
          {rows.length ? (
            rows.map((row, idx) => {
              const items = [...(row.domains || []), ...(row.cidrs || [])];
              return (
                <li key={`${row.preset || row.label}-${idx}`} className="site-block-item route-rule-item">
                  <div className="route-rule-main">
                    <div className="route-rule-title">
                      <strong>{row.label || row.preset || "?"}</strong>
                      <span className="hint">→ {label(row.route || "")}</span>
                      <span className="hint">
                        · {(row.domains || []).length} / {(row.cidrs || []).length} cidr
                      </span>
                    </div>
                    <div className="route-preview-chips">
                      {items.slice(0, 6).map((x) => (
                        <code key={x} className="route-preview-chip">
                          {x}
                        </code>
                      ))}
                      {items.length > 6 ? <span className="hint">+{items.length - 6}</span> : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="site-block-remove"
                    title={t("common.delete")}
                    aria-label={t("common.delete")}
                    onClick={() => setRows(rows.filter((_, i) => i !== idx))}
                  >
                    🗑️
                  </button>
                </li>
              );
            })
          ) : (
            <li className="hint">{t("common.list_empty")}</li>
          )}
        </ul>
      </Modal>
      {suggest ? (
        <Modal
          id="route-suggest-modal"
          title={t("routes.candidates")}
          cardClass="route-suggest-card"
          onClose={() => setSuggest(null)}
          footer={
            <button type="button" className="primary" onClick={confirmSuggest}>
              {t("common.to_draft")}
            </button>
          }
        >
          <div className="route-suggest-body">
            {suggest.warnings.length ? (
              <div className="route-suggest-alert" role="status">
                {suggest.warnings.join(" · ")}
              </div>
            ) : null}
            {suggest.notes || sourceText ? (
              <div className="route-suggest-llm" role="status">
                <div className="route-suggest-llm-label">{t("routes.llm_rec")}</div>
                <p className="route-suggest-notes">{suggest.notes}</p>
                <p className="route-suggest-source hint">
                  {sourceText ? `${t("common.source")}${sourceText}` : ""}
                </p>
              </div>
            ) : null}
            <label className="ui-field">
              <span className="ui-field-label">{t("common.route")}</span>
              {routeSelect(suggest.route, (route) => setSuggest({ ...suggest, route }))}
            </label>
            <div className="route-suggest-section">
              <div className="route-suggest-section-title">{t("common.domains")}</div>
              <div className="route-suggest-list">
                {pickList("pickedDomains", suggest.domains, t("common.no_data"))}
              </div>
            </div>
            <div className="route-suggest-section">
              <div className="route-suggest-section-title">CIDR</div>
              <div className="route-suggest-list">
                {pickList("pickedCidrs", suggest.cidrs, t("common.no_data"))}
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
