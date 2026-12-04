/** Bottom sheet «Ещё» — вторичные разделы на телефоне. */

import { useEffect, useRef, type ReactNode } from "react";

import { t } from "../i18n";
import { MOBILE_MORE_TABS } from "./mobileNav";
import { NAV_GROUPS } from "./navItems";
import type { TabId } from "./tabs";
import { TAB_TITLE_KEYS } from "./tabs";

const TAB_ICONS = new Map<TabId, ReactNode>();
for (const group of NAV_GROUPS) {
  for (const item of group.items) {
    TAB_ICONS.set(item.tab, item.icon);
  }
}

type Props = {
  open: boolean;
  tab: TabId;
  onClose: () => void;
  onSelect: (tab: TabId) => void;
  isGated: (tab: TabId) => boolean;
};

export function MoreSheet({ open, tab, onClose, onSelect, isGated }: Props) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const pick = (id: TabId) => {
    if (isGated(id)) return;
    onSelect(id);
    onClose();
  };

  return (
    <>
      <div
        className="mobile-more-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        className="mobile-more-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.more")}
      >
        <ul className="mobile-more-list">
          {MOBILE_MORE_TABS.map((id) => {
            const gated = isGated(id);
            const active = tab === id;
            return (
              <li key={id}>
                <button
                  type="button"
                  className={`mobile-more-item${active ? " is-active" : ""}${gated ? " is-disabled" : ""}`}
                  disabled={gated}
                  aria-disabled={gated}
                  aria-current={active ? "page" : undefined}
                  onClick={() => pick(id)}
                >
                  {TAB_ICONS.get(id)}
                  <span className="mobile-more-label">{t(TAB_TITLE_KEYS[id])}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}