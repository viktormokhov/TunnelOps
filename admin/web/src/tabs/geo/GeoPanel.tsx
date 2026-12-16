/** Единая вкладка Гео: домен + exit, DPI, импорт/экспорт. */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { DpiBypassModal } from "../../modals/DpiBypassModal";
import { GeoHelpModal } from "../../modals/GeoHelpModal";
import { GeoImportModal } from "../../modals/GeoImportModal";
import { fetchGeoList, qk } from "../../queryClient";
import { RouteBadge, exitColor, routeBadgeClass } from "../../routing/badges";
import { fetchRoutingSettings, putRoutingSettings } from "../../routing/save";
import { draftFromSnapshot, fallbackExitId } from "../../routing/state";
import type { DpiBypass, DpiBypassMode, RoutingSnapshot } from "../../routing/types";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import { loadGeoCache } from "../routing/journalGeo";
import { downloadGeoRoutesJson, parseGeoRoutesJson } from "./geoIo";
import {
  mergeGeoRouteRows,
  mergeIncomingGeoRoutes,
  normalizeGeoRouteDomain,
  normalizeGeoRouteId,
  removeGeoRouteRow,
  splitGeoRouteRows,
  upsertGeoRouteRow,
  type GeoRouteRow,
} from "./geoRoutes";

type Props = {
  active: boolean;
};

function normalizeDpiDraft(raw: DpiBypass | Record<string, unknown> | undefined): DpiBypass {
  if (!raw || typeof raw !== "object") return { mode: "off", domains: [] };
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.domains) || "mode" in obj) {
    const modeRaw = String(obj.mode || "off");
    const mode = (modeRaw === "fragment" ? "record" : modeRaw) as DpiBypassMode;
    const domains = (Array.isArray(obj.domains) ? obj.domains : [])
      .map((d) => String(d || "").trim())
      .filter(Boolean);
    return { mode: mode === "record" ? "record" : "off", domains };
  }
  // legacy { <preset>: "record" } — домены уже развернуты на сервере после save
  const domains: string[] = [];
  let mode: DpiBypassMode = "off";
  for (const [key, val] of Object.entries(obj)) {
    const m = String(val || "");
    if (m === "record" || m === "fragment") {
      mode = "record";
      domains.push(key);
    }
  }
  return { mode, domains };
}

function summarizeGeoApply(steps: string[], domainCount: number): { text: string; kind: "ok" | "warn" | "err" } {
  const flat = steps.map((s) => String(s || "").trim()).filter(Boolean);
  const fail = flat.find((s) => /bad json|\bFAIL\b|: error\b|Exception/i.test(s));
  // \s* перед (?!OK) ломается: бэктрек на пустой \s* видит " OK" ≠ "OK" → ложный hardFail
  const hardFail = flat.some(
    (s) =>
      /sing-box check:(?!\s*OK\b)/i.test(s) ||
      /reload sing-box:(?!\s*OK\b)/i.test(s),
  );
  if (hardFail) {
    return { text: fail?.slice(0, 72) || t("common.error"), kind: "err" };
  }
  if (fail) {
    const short = fail.length > 56 ? `${fail.slice(0, 53)}…` : fail;
    return { text: `${t("geo.saved_warn")} · ${short}`, kind: "warn" };
  }
  return { text: t("geo.saved_n", { n: domainCount }), kind: "ok" };
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const idx = lower.indexOf(needle);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + needle.length)}</mark>
      {text.slice(idx + needle.length)}
    </>
  );
}

export function GeoPanel({ active }: Props) {
  const { routing, setRouting } = useShell();
  const qc = useQueryClient();
  const [rows, setRows] = useState<GeoRouteRow[]>([]);
  const [routingDraft, setRoutingDraft] = useState<RoutingSnapshot | null>(null);
  const [search, setSearch] = useState("");
  const [input, setInput] = useState("");
  const [selectedRoute, setSelectedRoute] = useState("");
  const [editDomain, setEditDomain] = useState<string | null>(null);
  const [editHost, setEditHost] = useState("");
  const [editRoute, setEditRoute] = useState("");
  const [status, setStatus] = useState("");
  const [statusKind, setStatusKind] = useState<"ok" | "warn" | "err" | "">("");
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importPending, setImportPending] = useState<GeoRouteRow[] | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [dpiDomainsText, setDpiDomainsText] = useState("");
  const [dpiOpen, setDpiOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const seeded = useRef(false);

  const geoQ = useQuery({
    queryKey: qk.geo,
    queryFn: fetchGeoList,
    enabled: active,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (!routing) return;
    const next = draftFromSnapshot(routing);
    next.dpi_bypass = normalizeDpiDraft(next.dpi_bypass);
    setRoutingDraft(next);
    setDpiDomainsText((next.dpi_bypass.domains || []).join("\n"));
    const def = next.default_exit || fallbackExitId(next) || "";
    setSelectedRoute((prev) => prev || def);
  }, [routing]);

  useEffect(() => {
    if (!active) {
      seeded.current = false;
      return;
    }
    if (!geoQ.data || !routing || seeded.current) return;
    seeded.current = true;
    const snap = draftFromSnapshot(routing);
    const def = snap.default_exit || fallbackExitId(snap) || "";
    setRows(
      mergeGeoRouteRows(
        geoQ.data,
        snap.domain_routes || [],
        def,
      ),
    );
    setSelectedRoute(def);
  }, [active, geoQ.data, routing]);

  useEffect(() => {
    if (!helpOpen && !importOpen && !dpiOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setHelpOpen(false);
      setImportOpen(false);
      setImportPending(null);
      setDpiOpen(false);
      setEditDomain(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [helpOpen, importOpen, dpiOpen]);

  const snapshot = routingDraft || routing;
  const defaultExit = snapshot?.default_exit || fallbackExitId(snapshot || {}) || "";
  const exitChoices = useMemo(() => {
    return (snapshot?.exits || [])
      .filter((ex) => ex?.id && ex.id !== "direct" && ex.id !== "reject")
      .map((ex) => ({ id: ex.id, label: ex.label || ex.id }));
  }, [snapshot]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const label = `${row.domain} ${row.route}`.toLowerCase();
      return label.includes(q);
    });
  }, [rows, search]);

  const listLoading =
    rows.length === 0 &&
    !geoQ.isError &&
    (geoQ.isLoading || geoQ.isPending || !geoQ.data || !routing || !seeded.current);

  const markDirty = (next: GeoRouteRow[]) => {
    setRows(next);
    setStatus(t("s.fd697cbde2"));
  };

  const onAdd = (e: FormEvent) => {
    e.preventDefault();
    const domain = normalizeGeoRouteDomain(input);
    if (!domain) {
      setStatus(t("routes.enter_domain"));
      return;
    }
    const route = selectedRoute || defaultExit;
    markDirty(upsertGeoRouteRow(rows, domain, route, defaultExit));
    setInput("");
  };

  const onRemove = (domain: string) => {
    markDirty(removeGeoRouteRow(rows, domain));
    if (editDomain === domain) setEditDomain(null);
  };

  const startEdit = (row: GeoRouteRow) => {
    setEditDomain(row.domain);
    setEditHost(row.domain);
    setEditRoute(normalizeGeoRouteId(row.route, defaultExit) || defaultExit);
  };

  const cancelEdit = () => setEditDomain(null);

  const commitEdit = () => {
    if (!editDomain) return;
    const host = normalizeGeoRouteDomain(editHost);
    if (!host) {
      setStatus(t("routes.enter_domain"));
      return;
    }
    let next = removeGeoRouteRow(rows, editDomain);
    next = upsertGeoRouteRow(next, host, editRoute, defaultExit);
    markDirty(next);
    setEditDomain(null);
  };

  const onSave = () => {
    if (!snapshot) return;
    withBusy(busy, setBusy, async () => {
      setStatus(t("common.applying"));
      setStatusKind("");
      const exitIds = (snapshot.exits || []).map((ex) => ex.id);
      const { geoDomains, domainRoutes } = splitGeoRouteRows(
        rows,
        defaultExit,
        exitIds,
      );
      const dpiDomains = dpiDomainsText
        .split(/[\n,;\s]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      const dpi_bypass: DpiBypass = {
        mode: dpiDomains.length ? (dpiMode === "off" ? "record" : dpiMode) : "off",
        domains: dpiDomains,
      };
      const draft: RoutingSnapshot = {
        ...snapshot,
        domain_routes: domainRoutes,
        dpi_bypass,
      };
      // Сначала список без apply, потом один routing-save с reload (раньше было 2× apply).
      const geoData = (await api("/api/lists/geo", {
        method: "PUT",
        body: JSON.stringify({ items: geoDomains, apply: false }),
      })) as {
        apply?: { steps?: string[] };
        message?: string;
        count?: number;
      } | null;
      const routingResult = await putRoutingSettings(draft, { probeHealth: false });
      const loaded = await fetchRoutingSettings(false, routing);
      if (loaded) {
        setRouting(loaded);
        setRoutingDraft(draftFromSnapshot(loaded));
      }
      seeded.current = false;
      qc.setQueryData(qk.geo, geoDomains);
      const fresh = await geoQ.refetch();
      if (fresh.data && loaded) {
        setRows(
          mergeGeoRouteRows(
            fresh.data,
            loaded.domain_routes || [],
            loaded.default_exit || "",
          ),
        );
      }
      seeded.current = true;
      await loadGeoCache(true);
      const steps = [
        ...(routingResult?.steps || []),
        ...(geoData?.apply?.steps || []),
      ];
      const summary = summarizeGeoApply(steps, geoDomains.length);
      setStatus(summary.text);
      setStatusKind(summary.kind);
    }).catch((err) => {
      setStatus(String(err instanceof Error ? err.message : err));
      setStatusKind("err");
    });
  };

  const onExport = () => {
    downloadGeoRoutesJson(rows);
    setStatus(`${t("common.exported")}${t("plural.domains", { n: rows.length })}`);
  };

  const onImportFile = async (file: File) => {
    try {
      const incoming = parseGeoRoutesJson(await file.text(), defaultExit);
      if (!incoming.length) {
        setStatus(t("ip.file_empty"));
        return;
      }
      setImportPending(incoming);
      setImportOpen(true);
    } catch (err) {
      setStatus(String(err instanceof Error ? err.message : err));
    }
  };

  const applyImport = (replace: boolean) => {
    if (!importPending) return;
    markDirty(mergeIncomingGeoRoutes(rows, importPending, replace, defaultExit));
    setImportOpen(false);
    setImportPending(null);
    setStatus(replace ? t("geo.replaced_unsaved") : t("domains.imported_unsaved"));
  };

  const dpiBypass = normalizeDpiDraft(routingDraft?.dpi_bypass || snapshot?.dpi_bypass);
  const dpiMode = (dpiBypass.mode === "record" ? "record" : "off") as DpiBypassMode;

  const applyDpiDraft = (mode: DpiBypassMode, text: string) => {
    const domains = text
      .split(/[\n,;\s]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    const nextMode: DpiBypassMode =
      !domains.length || mode === "off" ? "off" : "record";
    setDpiDomainsText(domains.join("\n"));
    setRoutingDraft((prev) => {
      const base = prev || (snapshot ? draftFromSnapshot(snapshot) : null);
      if (!base) return prev;
      return {
        ...base,
        dpi_bypass: { mode: nextMode, domains },
      };
    });
    setStatus(t("s.fd697cbde2"));
    setStatusKind("");
  };

  const q = search.trim();
  const countText = q
    ? `${filtered.length}${t("common.of")}${rows.length}`
    : String(rows.length);
  const countTitle = q
    ? `${t("common.shown")}${filtered.length}${t("common.of")}${t("plural.domains", { n: rows.length })}`
    : t("plural.domains", { n: rows.length });

  if (!snapshot) return null;

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.geo")}</h2>
        <button
          type="button"
          className="clients-help-btn"
          id="geo-help-open"
          title={t("common.help")}
          aria-label={t("help.geo")}
          onClick={() => setHelpOpen(true)}
        >
          ⓘ
        </button>
      </div>
      <p
        className="hint"
        dangerouslySetInnerHTML={{ __html: t("geo.hint") }}
      />

      <div className="geo-dpi-bar">
        <button
          type="button"
          className={`geo-dpi-open${dpiMode !== "off" && (dpiBypass.domains || []).length ? " is-on" : ""}`}
          onClick={() => setDpiOpen(true)}
          aria-label={t("domains.dpi_title")}
          title={t("domains.dpi_title")}
        >
          <span className="geo-dpi-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path
                fill="currentColor"
                d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm0 4.5c.83 0 1.5.67 1.5 1.5v.5h1.75c.41 0 .75.34.75.75v5.5c0 .41-.34.75-.75.75H8.75A.75.75 0 018 14.75v-5.5c0-.41.34-.75.75-.75H10.5V8c0-.83.67-1.5 1.5-1.5zm0 2c-.28 0-.5.22-.5.5v.5h1V9c0-.28-.22-.5-.5-.5z"
              />
            </svg>
          </span>
          <span className="geo-dpi-copy">
            <strong>{t("domains.dpi_title")}</strong>
            <span>
              {dpiMode === "off"
                ? t("domains.dpi_status_off")
                : (dpiBypass.domains || []).length
                  ? t("domains.dpi_status_on", {
                      n: (dpiBypass.domains || []).length,
                    })
                  : t("domains.dpi_status_empty")}
            </span>
          </span>
        </button>
      </div>

      <div className="geo-card">
        <div className="geo-card-head">
          <label className="geo-filter" htmlFor="geo-search">
            <svg
              className="geo-filter-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <path
                fill="currentColor"
                d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"
              />
            </svg>
            <input
              type="search"
              id="geo-search"
              placeholder={t("common.find_in_list")}
              autoComplete="off"
              spellCheck={false}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span id="geo-count" className="geo-count" title={countTitle}>
            {countText}
          </span>
        </div>

        <ul
          id="geo-domain-list"
          className={`geo-domain-list domain-route-list${filtered.length ? "" : " hidden"}`}
          aria-label={t("geo.list")}
        >
          {filtered.map((row) => {
            const editing = editDomain === row.domain;
            return (
              <li
                key={row.domain}
                className={`geo-domain-item domain-route-item${editing ? " is-editing" : ""}`}
              >
                {editing ? (
                  <>
                    <div className="geo-col-domain">
                      <input
                        type="text"
                        className="geo-inline-input"
                        value={editHost}
                        spellCheck={false}
                        aria-label={t("geo.edit_domain")}
                        autoFocus
                        onChange={(e) => setEditHost(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitEdit();
                          }
                          if (e.key === "Escape") cancelEdit();
                        }}
                      />
                    </div>
                    <div className="geo-col-exit">
                      <select
                        className="geo-inline-select"
                        value={editRoute}
                        aria-label={t("geo.edit_exit")}
                        onChange={(e) => setEditRoute(e.target.value)}
                        style={
                          exitColor(snapshot, editRoute)
                            ? {
                                ["--exit-color" as string]: exitColor(
                                  snapshot,
                                  editRoute,
                                ),
                              }
                            : undefined
                        }
                      >
                        {exitChoices.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.id === defaultExit
                              ? `${t("geo.route_global")}: ${c.label}`
                              : c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="geo-route-actions">
                      <button
                        type="button"
                        className="geo-icon-btn geo-icon-save"
                        title={t("common.save")}
                        aria-label={t("common.save")}
                        onClick={commitEdit}
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        className="geo-icon-btn"
                        title={t("common.cancel")}
                        aria-label={t("common.cancel")}
                        onClick={cancelEdit}
                      >
                        ✕
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="geo-col-domain">
                      <code className="domain-route-host">
                        {highlightMatch(row.domain, q)}
                      </code>
                    </div>
                    <div className="geo-col-exit">
                      <RouteBadge snapshot={snapshot} route={row.route} />
                    </div>
                    <div className="geo-route-actions">
                      <button
                        type="button"
                        className="geo-icon-btn"
                        title={`${t("common.edit")} ${row.domain}`}
                        aria-label={`${t("common.edit")} ${row.domain}`}
                        onClick={() => startEdit(row)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="geo-icon-btn geo-icon-danger"
                        title={`${t("common.delete")} ${row.domain}`}
                        aria-label={`${t("common.delete")} ${row.domain}`}
                        onClick={() => onRemove(row.domain)}
                      >
                        ×
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {listLoading ? (
          <p
            id="geo-empty"
            className="geo-empty geo-loading"
            role="status"
            aria-busy="true"
            aria-label={t("common.loading")}
          >
            <span className="geo-spinner" aria-hidden="true" />
            <span>{t("common.loading")}</span>
          </p>
        ) : filtered.length === 0 ? (
          <p id="geo-empty" className="geo-empty">
            {rows.length === 0 ? t("common.list_empty") : t("common.nothing_found")}
          </p>
        ) : null}

        <form
          className="geo-composer domain-composer"
          id="geo-add-form"
          autoComplete="off"
          onSubmit={onAdd}
        >
          <input
            type="text"
            id="geo-add-input"
            placeholder={t("geo.add_ph")}
            spellCheck={false}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <div
            id="geo-exit-options"
            className="domain-exit-options"
            role="radiogroup"
            aria-label={t("common.exit")}
          >
            {exitChoices.map((c) => {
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
                    name="geo-route-exit"
                    value={c.id}
                    checked={selectedRoute === c.id}
                    onChange={() => setSelectedRoute(c.id)}
                  />
                  <span className="domain-exit-option-body">
                    {color ? (
                      <i className="exit-color-dot" style={{ background: color }} />
                    ) : null}
                    <span className="domain-exit-label">{c.label}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <button type="submit" className="primary" id="geo-add-btn">
            {t("common.add")}
          </button>
        </form>
      </div>

      <div className="geo-actions">
        <div className="geo-file-actions" role="group" aria-label={t("geo.file")}>
          <button type="button" id="geo-export" className="geo-file-btn" onClick={onExport}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"
              />
            </svg>
            <span>{t("common.export")}</span>
          </button>
          <button
            type="button"
            id="geo-import"
            className="geo-file-btn"
            onClick={() => fileRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"
              />
            </svg>
            <span>{t("common.import")}</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            id="geo-import-file"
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
            id="geo-save"
            disabled={busy}
            onClick={onSave}
          >
            {t("common.save_apply")}
          </button>
          <span
            className={`panel-status${statusKind ? ` is-${statusKind}` : ""}`}
            data-panel="geo"
            role="status"
            title={status}
          >
            {status}
          </span>
        </div>
      </div>

      <GeoImportModal
        open={importOpen}
        summary={
          importPending
            ? t("geo.import_ask", {
                label: t("plural.domains", { n: importPending.length }),
                cur: rows.length,
              })
            : ""
        }
        onClose={() => {
          setImportOpen(false);
          setImportPending(null);
        }}
        onMerge={() => applyImport(false)}
        onReplace={() => applyImport(true)}
      />
      <GeoHelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <DpiBypassModal
        open={dpiOpen}
        mode={dpiMode}
        domainsText={dpiDomainsText}
        onClose={() => setDpiOpen(false)}
        onSave={(mode, text) => {
          applyDpiDraft(mode, text);
          setDpiOpen(false);
        }}
      />
    </>
  );
}
