/** Редактор маршрутов по доменам. */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { t } from "../../i18n";
import { RouteBadge, exitColor, routeBadgeClass, routeLabel } from "../../routing/badges";
import {
  downloadDomainRoutesJson,
  importDomainRoutesConfirm,
  normalizeDomainRouteRows,
} from "../../routing/domainIo";
import { fetchRoutingSettings, putRoutingSettings } from "../../routing/save";
import { draftFromSnapshot, fallbackExitId } from "../../routing/state";
import type { RoutingSnapshot } from "../../routing/types";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";

export function DomainsPanel() {
  const { routing, setRouting } = useShell();
  const [draft, setDraft] = useState<RoutingSnapshot | null>(null);
  const [search, setSearch] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [selectedRoute, setSelectedRoute] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (routing) {
      const next = draftFromSnapshot(routing);
      setDraft(next);
      setSelectedRoute(
        next.default_exit || fallbackExitId(next) || "direct",
      );
    }
  }, [routing]);

  const snapshot = draft || routing;
  const choices = snapshot?.route_choices || [];

  const filtered = useMemo(() => {
    const rows = snapshot?.domain_routes || [];
    const q = search.trim().toLowerCase();
    if (!q) return rows.map((row, idx) => ({ row, idx }));
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        const label = `${row.domain} ${routeLabel(snapshot!, row.route)}`.toLowerCase();
        return label.includes(q);
      });
  }, [search, snapshot]);

  const addDomain = () => {
    if (!snapshot) return;
    const domain = domainInput.trim().toLowerCase().replace(/^\./, "");
    const route = selectedRoute || fallbackExitId(snapshot) || "direct";
    if (!domain) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const domain_routes = [...(prev.domain_routes || [])];
      const existing = domain_routes.findIndex((r) => r.domain === domain);
      if (existing >= 0) domain_routes[existing] = { domain, route };
      else domain_routes.push({ domain, route });
      domain_routes.sort((a, b) => a.domain.localeCompare(b.domain));
      return { ...prev, domain_routes };
    });
    setDomainInput("");
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    addDomain();
  };

  const removeAt = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const domain_routes = [...(prev.domain_routes || [])];
      domain_routes.splice(idx, 1);
      return { ...prev, domain_routes };
    });
  };

  const onSave = async () => {
    if (!draft) return;
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.applying"));
      try {
        const data = await putRoutingSettings(draft);
        const loaded = await fetchRoutingSettings(false, routing);
        if (loaded) setRouting(loaded);
        setStatus((data?.steps || []).join("; ") || t("common.saved"));
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  };

  const onExport = () => {
    const rows = snapshot?.domain_routes || [];
    downloadDomainRoutesJson(rows);
    setStatus(`${t("common.exported")}${rows.length}`);
  };

  const onImportFile = async (file: File) => {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      setStatus(t("err.bad_json"));
      return;
    }
    const incoming = normalizeDomainRouteRows(data);
    if (!incoming.length) {
      setStatus(t("ip.file_empty"));
      return;
    }
    const current = snapshot?.domain_routes || [];
    const outcome = importDomainRoutesConfirm(incoming, current);
    if (!outcome) return;
    setDraft((prev) => (prev ? { ...prev, domain_routes: outcome.rows } : prev));
    setStatus(outcome.replace ? t("geo.replaced_unsaved") : t("ip.imported_unsaved"));
  };

  if (!snapshot) return null;

  const total = (snapshot.domain_routes || []).length;
  const listEmpty = total === 0;
  const filterEmpty = !listEmpty && filtered.length === 0;

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.domains")}</h2>
      </div>
      <p className="hint">{t("domains.lead")}</p>

      <div className="geo-card domain-card">
        <div className="geo-card-head">
          <label className="geo-filter" htmlFor="domain-search">
            <svg className="geo-filter-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
              />
            </svg>
            <input
              type="search"
              id="domain-search"
              placeholder={t("domains.search_ph")}
              autoComplete="off"
              spellCheck={false}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span id="domain-count" className="geo-count">
            {total}
          </span>
        </div>

        <ul
          id="domain-route-list"
          className="geo-domain-list domain-route-list"
          aria-label={t("nav.domains")}
        >
          {filtered.map(({ row, idx }) => (
            <li key={`${row.domain}-${idx}`} className="geo-domain-item domain-route-item">
              <div className="domain-route-item-main">
                <code className="domain-route-host">{row.domain}</code>
                <RouteBadge snapshot={snapshot} route={row.route} />
              </div>
              <button
                type="button"
                className="geo-domain-remove remove-domain-route"
                data-idx={idx}
                title={`${t("common.delete")} ${row.domain}`}
                onClick={() => removeAt(idx)}
              >
                {t("common.delete")}
              </button>
            </li>
          ))}
        </ul>
        <p
          id="domain-empty"
          className={`geo-empty${listEmpty || filterEmpty ? "" : " hidden"}`}
        >
          {listEmpty ? t("common.list_empty") : t("common.nothing_found")}
        </p>

        <form className="geo-composer domain-composer" id="domain-add-form" autoComplete="off" onSubmit={onSubmit}>
          <input
            type="text"
            id="domain-route-input"
            placeholder="example.com"
            spellCheck={false}
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addDomain();
              }
            }}
          />
          <div
            id="domain-route-exit-options"
            className="domain-exit-options"
            role="radiogroup"
            aria-label={t("common.exit")}
          >
            {choices.length ? (
              choices.map((c) => {
                const cls = routeBadgeClass(c.id);
                const color = exitColor(snapshot, c.id);
                return (
                  <label
                    key={c.id}
                    className={`domain-exit-option ${cls}`}
                    style={color ? { ["--exit-color" as string]: color } : undefined}
                  >
                    <input
                      type="radio"
                      name="domain-route-exit"
                      value={c.id}
                      checked={selectedRoute === c.id}
                      onChange={() => setSelectedRoute(c.id)}
                    />
                    <span className="domain-exit-option-body">
                      <span className="domain-exit-label">{c.label}</span>
                    </span>
                  </label>
                );
              })
            ) : (
              <span className="hint">{t("exits.none").replace(/<[^>]+>/g, "")}</span>
            )}
          </div>
          <button type="submit" className="primary" id="domain-route-add">
            {t("common.add")}
          </button>
        </form>
      </div>

      <div className="geo-actions">
        <div className="geo-file-actions" role="group" aria-label={t("geo.file")}>
          <button type="button" id="domain-export" className="geo-file-btn" onClick={onExport}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
            </svg>
            <span>{t("common.export")}</span>
          </button>
          <button
            type="button"
            id="domain-import"
            className="geo-file-btn"
            onClick={() => fileRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path fill="currentColor" d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z" />
            </svg>
            <span>{t("common.import")}</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            id="domain-import-file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void onImportFile(file);
            }}
          />
        </div>
        <div className="geo-save-wrap">
          <button
            type="button"
            className={`primary${busy ? " is-saving" : ""}`}
            id="save-domains"
            disabled={busy}
            onClick={onSave}
          >
            {t("common.save_apply")}
          </button>
          <span id="domains-status" className="hint panel-status" data-panel="domains" role="status">
            {status}
          </span>
        </div>
      </div>
    </>
  );
}