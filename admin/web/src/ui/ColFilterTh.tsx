/** Заголовок колонки с поповером фильтра. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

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

type PopPos = { top: number; left: number; maxHeight: number };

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
  const [pos, setPos] = useState<PopPos | null>(null);
  const rootRef = useRef<HTMLTableCellElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    if (closeOpenPopover && closeOpenPopover !== close) closeOpenPopover();
    closeOpenPopover = close;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || popRef.current?.contains(t)) return;
      close();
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

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const btn = btnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const width = 200;
      const pad = 8;
      let left = r.left;
      if (left + width > window.innerWidth - pad) {
        left = Math.max(pad, r.right - width);
      }
      const top = r.bottom + 6;
      const maxHeight = Math.max(120, Math.min(256, window.innerHeight - top - pad));
      setPos({ top, left, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const aria = `${lang() === "en" ? "Filter" : "Фильтр"}: ${label}`;

  const popover =
    open && pos
      ? createPortal(
          <div
            ref={popRef}
            className="col-filter-popover is-portal"
            data-col-filter={filterKey}
            style={{
              top: pos.top,
              left: pos.left,
              maxHeight: pos.maxHeight,
            }}
          >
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
          </div>,
          document.body,
        )
      : null;

  return (
    <th ref={rootRef} data-col-filter={filterKey}>
      <div className="th-filter">
        <span>{label}</span>
        <button
          ref={btnRef}
          type="button"
          className={`col-filter-btn${selected.size ? " is-active" : ""}`}
          aria-label={aria}
          aria-expanded={open}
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
      {popover}
    </th>
  );
}
