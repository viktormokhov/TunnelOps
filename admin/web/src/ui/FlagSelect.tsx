/** Страна exit: select в стиле проекта, меню в portal (как SniCombo). */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";

import { lang, t } from "../i18n";
import {
  countryLabel,
  flagCircleUrl,
  normalizeFlagCode,
  sortedCountries,
} from "../modals/countryFlags";

type Props = {
  value: string;
  onChange: (code: string) => void;
  id?: string;
  disabled?: boolean;
  allowEmpty?: boolean;
  className?: string;
  /** В таблице — только круглый флаг. */
  compact?: boolean;
};

export function FlagSelect({
  value,
  onChange,
  id,
  disabled,
  allowEmpty = true,
  className,
  compact = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const locale = lang() === "en" ? "en" : "ru";
  const code = normalizeFlagCode(value);
  const countries = useMemo(() => sortedCountries(locale), [locale]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return countries;
    return countries.filter(
      (c) =>
        c.code.includes(needle) ||
        c.label.toLowerCase().includes(needle),
    );
  }, [countries, q]);

  const placeMenu = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const colorRow = rootRef.current
      ?.closest(".exit-color-field")
      ?.querySelector(".exit-color-row") as HTMLElement | null;
    const colorW = colorRow?.getBoundingClientRect().width || 0;
    // Как ряд сватчей (1-я…последняя); иначе — ширина триггера / минимум.
    const width = compact
      ? Math.max(280, colorW || 280)
      : Math.round(colorW || r.width || 280);
    const gap = 4;
    const preferred = Math.min(28 * 16, Math.floor(window.innerHeight * 0.7));
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const openUp = spaceBelow < preferred * 0.55 && spaceAbove > spaceBelow;
    const avail = Math.max(0, openUp ? spaceAbove : spaceBelow);
    const height = Math.min(preferred, Math.max(280, avail || preferred));
    let left = colorRow ? colorRow.getBoundingClientRect().left : r.left;
    if (left + width > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - width - 12);
    }
    const top = openUp ? r.top - gap - height : r.bottom + gap;
    setMenuStyle({
      position: "fixed",
      left: Math.round(left),
      top: Math.round(Math.max(8, top)),
      width: Math.round(width),
      height: Math.round(height),
      maxHeight: Math.round(height),
      zIndex: 10000,
    });
  }, [compact]);

  useEffect(() => {
    if (!open) return;
    placeMenu();
    const onDoc = (e: MouseEvent) => {
      const el = e.target as Node;
      if (rootRef.current?.contains(el) || menuRef.current?.contains(el)) return;
      setOpen(false);
      setQ("");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQ("");
      }
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      placeMenu();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", placeMenu, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, placeMenu]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    requestAnimationFrame(placeMenu);
  }, [open, placeMenu]);

  const selectedLabel = code
    ? countryLabel(code, locale)
    : t("exit.node_flag_none");

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQ("");
  };

  const menu = (
    <div
      ref={menuRef}
      className={`flag-select-menu${open ? " flag-select-menu--portal" : " hidden"}`}
      role="listbox"
      style={open ? menuStyle : undefined}
    >
      <input
        ref={inputRef}
        type="text"
        className="flag-select-search"
        placeholder={t("exit.node_flag_search")}
        value={q}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="flag-select-list">
        {allowEmpty ? (
          <button
            type="button"
            className={`flag-select-option${!code ? " is-active" : ""}`}
            role="option"
            aria-selected={!code}
            onClick={() => pick("")}
          >
            <span className="flag-select-img is-empty" aria-hidden="true" />
            <span>{t("exit.node_flag_none")}</span>
          </button>
        ) : null}
        {filtered.map((c) => (
          <button
            key={c.code}
            type="button"
            className={`flag-select-option${code === c.code ? " is-active" : ""}`}
            role="option"
            aria-selected={code === c.code}
            onClick={() => pick(c.code)}
          >
            <img
              className="flag-select-img"
              src={flagCircleUrl(c.code, 80)}
              alt=""
              width={18}
              height={18}
              loading="lazy"
            />
            <span>{c.label}</span>
            <code className="flag-select-code">{c.code.toUpperCase()}</code>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className={`flag-select${open ? " is-open" : ""}${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      ref={rootRef}
    >
      <button
        ref={btnRef}
        type="button"
        id={id}
        className={
          compact ? "flag-select-compact-btn" : "flag-select-trigger ui-select"
        }
        disabled={disabled}
        title={selectedLabel}
        aria-label={selectedLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
      >
        {code ? (
          <img
            className="flag-select-img"
            src={flagCircleUrl(code, 80)}
            alt=""
            width={18}
            height={18}
            loading="lazy"
          />
        ) : (
          <span className="flag-select-img is-empty" aria-hidden="true" />
        )}
        {compact ? null : (
          <span className="flag-select-label">{selectedLabel}</span>
        )}
      </button>
      {open ? createPortal(menu, document.body) : null}
    </div>
  );
}

/** Круглый флаг exit (или null). */
export function ExitFlagImg({
  code,
  className = "exit-flag-round",
  size = 18,
}: {
  code?: string | null;
  className?: string;
  size?: number;
}) {
  const c = normalizeFlagCode(code);
  if (!c) return null;
  return (
    <img
      className={className}
      src={flagCircleUrl(c, 80)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
    />
  );
}
