/** Комбо SNI для Reality: поле + пресеты в портале. */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

import { t } from "../i18n";

export const REALITY_SNI_PRESETS = [
  { value: "www.vk.com", label: "VK · www.vk.com" },
  { value: "ya.ru", label: "Yandex · ya.ru" },
  { value: "www.yandex.ru", label: "Yandex · www.yandex.ru" },
  { value: "www.ozon.ru", label: "Ozon · www.ozon.ru" },
  { value: "www.wildberries.ru", label: "Wildberries · www.wildberries.ru" },
  { value: "www.microsoft.com", label: "Microsoft · www.microsoft.com" },
  { value: "www.apple.com", label: "Apple · www.apple.com" },
  { value: "www.samsung.com", label: "Samsung · www.samsung.com" },
  { value: "www.cloudflare.com", label: "Cloudflare · www.cloudflare.com" },
];

type Props = {
  value: string;
  onChange: (value: string) => void;
  onPick?: (host: string) => void;
  id?: string;
  name?: string;
  placeholder?: string;
};

export function SniCombo({
  value,
  onChange,
  onPick,
  id,
  name,
  placeholder = "www.vk.com",
}: Props) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const comboRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const cur = value.trim();

  const placeMenu = useCallback(() => {
    const combo = comboRef.current;
    const menu = menuRef.current;
    if (!combo || !menu) return;
    const r = combo.getBoundingClientRect();
    const width = Math.max(r.width, 220);
    const gap = 4;
    const maxH = Math.min(280, Math.floor(window.innerHeight * 0.5));
    const needed = Math.min(menu.scrollHeight || maxH, maxH);
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const openUp =
      spaceAbove >= Math.min(needed, 160) &&
      (spaceBelow < needed || r.bottom > window.innerHeight * 0.55);
    const height = Math.min(needed, openUp ? spaceAbove : spaceBelow, maxH);
    let left = r.left;
    if (left + width > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - width - 12);
    }
    const top = openUp ? r.top - gap - height : r.bottom + gap;
    setStyle({
      position: "fixed",
      left: Math.round(left),
      top: Math.round(Math.max(8, top)),
      width: Math.round(width),
      maxHeight: Math.round(Math.max(120, height)),
      zIndex: 10000,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    placeMenu();
    const onDoc = (e: MouseEvent) => {
      const el = e.target as Node;
      if (comboRef.current?.contains(el) || menuRef.current?.contains(el)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", placeMenu, { passive: true });
    window.addEventListener("scroll", placeMenu, { passive: true, capture: true });
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", placeMenu, true);
    };
  }, [open, placeMenu]);

  const menu = (
    <div
      ref={menuRef}
      className={`sni-combo-menu${open ? " sni-combo-menu--portal" : " hidden"}`}
      role="listbox"
      style={open ? style : undefined}
    >
      {REALITY_SNI_PRESETS.map((p) => (
        <button
          key={p.value}
          type="button"
          role="option"
          aria-selected={p.value === cur}
          className={`sni-combo-option${p.value === cur ? " is-selected" : ""}`}
          onClick={() => {
            onChange(p.value);
            onPick?.(p.value);
            setOpen(false);
          }}
        >
          {p.label}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={comboRef} className={`sni-combo${open ? " is-open" : ""}`}>
      <input
        type="text"
        id={id}
        name={name}
        className="sni-combo-input"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="sni-combo-toggle"
        aria-label={t("exit.sni_preset")}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ▾
      </button>
      {open ? createPortal(menu, document.body) : menu}
    </div>
  );
}
