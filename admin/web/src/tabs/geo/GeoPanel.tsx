/** Вкладка гео-блокировок: список, импорт/экспорт, сохранение. */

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
import { GeoHelpModal } from "../../modals/GeoHelpModal";
import { GeoImportModal } from "../../modals/GeoImportModal";
import { fetchGeoList, qk } from "../../queryClient";
import { withBusy } from "../../ui/busy";
import { loadGeoCache } from "../routing/journalGeo";
import {
  cleanGeoDomains,
  downloadGeoJson,
  mergeGeoDomains,
  normalizeGeoDomain,
  parseGeoDomainsJson,
} from "./geoIo";

type Props = {
  active: boolean;
};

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
  const qc = useQueryClient();
  const [domains, setDomains] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importPending, setImportPending] = useState<string[] | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const seeded = useRef(false);

  const geoQ = useQuery({
    queryKey: qk.geo,
    queryFn: fetchGeoList,
    enabled: active,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (!geoQ.data || seeded.current) return;
    seeded.current = true;
    setDomains(cleanGeoDomains(geoQ.data));
  }, [geoQ.data]);

  useEffect(() => {
    if (!helpOpen && !importOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setHelpOpen(false);
      setImportOpen(false);
      setImportPending(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [helpOpen, importOpen]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return domains;
    return domains.filter((d) => d.includes(q));
  }, [domains, search]);

  const markDirty = (next: string[]) => {
    setDomains(next);
    setStatus(t("s.fd697cbde2"));
  };

  const onAdd = (e: FormEvent) => {
    e.preventDefault();
    const domain = normalizeGeoDomain(input);
    if (!domain) {
      setStatus(t("routes.enter_domain"));
      return;
    }
    if (domains.includes(domain)) {
      setStatus(t("geo.already"));
      setInput("");
      return;
    }
    markDirty(mergeGeoDomains(domains, [domain]));
    setInput("");
  };

  const onRemove = (domain: string) => {
    markDirty(domains.filter((d) => d !== domain));
  };

  const onSave = () => {
    withBusy(busy, setBusy, async () => {
      setStatus(t("common.applying"));
      const data = (await api("/api/lists/geo", {
        method: "PUT",
        body: JSON.stringify({ items: domains }),
      })) as {
        apply?: { steps?: string[] };
        message?: string;
        count?: number;
      } | null;
      if (!data) return;
      if (data.apply?.steps?.length) setStatus(data.apply.steps.join("; "));
      else if (data.message) setStatus(data.message);
      else setStatus(`${t("common.saved_open")}${data.count ?? domains.length})`);
      seeded.current = false;
      qc.setQueryData(qk.geo, domains);
      const fresh = await geoQ.refetch();
      if (fresh.data) setDomains(cleanGeoDomains(fresh.data));
      seeded.current = true;
      await loadGeoCache(true);
    }).catch((err) => {
      setStatus(String(err instanceof Error ? err.message : err));
    });
  };

  const onExport = () => {
    downloadGeoJson(domains);
    setStatus(`${t("common.exported")}${t("plural.domains", { n: domains.length })}`);
  };

  const onImportFile = async (file: File) => {
    try {
      const incoming = parseGeoDomainsJson(await file.text());
      setImportPending(incoming);
      setImportOpen(true);
    } catch (err) {
      setStatus(String(err instanceof Error ? err.message : err));
    }
  };

  const applyImport = (replace: boolean) => {
    if (!importPending) return;
    markDirty(mergeGeoDomains(domains, importPending, replace));
    setImportOpen(false);
    setImportPending(null);
    setStatus(replace ? t("geo.replaced_unsaved") : t("domains.imported_unsaved"));
  };

  const q = search.trim();
  const countText = q
    ? `${filtered.length}${t("common.of")}${domains.length}`
    : String(domains.length);
  const countTitle = q
    ? `${t("common.shown")}${filtered.length}${t("common.of")}${t("plural.domains", { n: domains.length })}`
    : t("plural.domains", { n: domains.length });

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
          className={`geo-domain-list${filtered.length ? "" : " hidden"}`}
          aria-label={t("geo.list")}
        >
          {filtered.map((domain) => (
            <li key={domain} className="geo-domain-item">
              <code>{highlightMatch(domain, q)}</code>
              <button
                type="button"
                className="geo-domain-remove"
                title={`${t("common.delete")} ${domain}`}
                onClick={() => onRemove(domain)}
              >
                {t("common.delete")}
              </button>
            </li>
          ))}
        </ul>
        <p
          id="geo-empty"
          className={`geo-empty${filtered.length ? " hidden" : ""}`}
        >
          {domains.length === 0
            ? t("common.list_empty")
            : t("common.nothing_found")}
        </p>

        <form
          className="geo-composer"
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
          <span className="panel-status" data-panel="geo" role="status">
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
                cur: domains.length,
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
    </>
  );
}
