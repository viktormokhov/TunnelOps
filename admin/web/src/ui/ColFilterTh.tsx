/** Заголовок колонки с поповером фильтра. */

import { useEffect, useRef, useState } from "react";

import { lang, t } from "../i18n";

export type ColFacet = {
  value: string;
  label?: string;
  count?: number;
};

type Props = {
  label: string;
  filterKey: string;
  facets: ColFacet[];
  selected: Set<string>;
  onToggle: (value: string, checked: boolean) => void;
  onAll: (facets: ColFacet[]) => void;
  onNone: () => void;
};

let closeOpenPopover: (() => void) | null = null;

function cleanText(key: string, fallbackEn: string, fallbackRu: string): string {
  const v = t(key);
  if (v !== key && !/[<>]/.test(v)) return v;
  return lang() === "en" ? fallbackEn : fallbackRu;
}

export function ColFilterTh({
  label,
  filterKey,
  facets,
  selected,
  onToggle,
  onAll,
  onNone,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLTableCellElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    if (closeOpenPopover && closeOpenPopover !== close) closeOpenPopover();
    closeOpenPopover = close;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      if (closeOpenPopover === close) closeOpenPopover = null;
    };
  }, [open]);

  const aria = `${lang() === "en" ? "Filter" : "Фильтр"}: ${label}`;

  return (
    <th ref={rootRef} data-col-filter={filterKey}>
      <div className="th-filter">
        <span>{label}</span>
        <button
          type="button"
          className={`col-filter-btn${selected.size ? " is-active" : ""}`}
          aria-label={aria}
          onClick={() => setOpen((v) => !v)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z"
            />
          </svg>
        </button>
      </div>
      <div className={`col-filter-popover${open ? "" : " hidden"}`}>
        <div className="col-filter-actions">
          <button
            type="button"
            onClick={() => {
              onAll(facets);
              setOpen(false);
            }}
          >
            {cleanText("common.all", "All", "Все")}
          </button>
          <button
            type="button"
            onClick={() => {
              onNone();
              setOpen(false);
            }}
          >
            {cleanText("common.reset", "Reset", "Сброс")}
          </button>
        </div>
        {facets.map((item) => (
          <label key={item.value} className="col-filter-option">
            <input
              type="checkbox"
              checked={selected.has(item.value)}
              onChange={(e) => onToggle(item.value, e.target.checked)}
            />
            <span>{item.label || item.value}</span>
            {item.count != null ? (
              <span className="col-filter-count">{item.count}</span>
            ) : null}
          </label>
        ))}
      </div>
    </th>
  );
}
