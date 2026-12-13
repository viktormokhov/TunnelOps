/** Bottom sheet «Ещё» — вторичные разделы на телефоне. */

import { useEffect, useRef, type ReactNode } from "react";

import { t } from "../i18n";
import { useShell } from "./ShellContext";
import { MOBILE_MORE_TABS } from "./mobileNav";
import { NAV_GROUPS } from "./navItems";
import type { TabId } from "./tabs";
import { TAB_TITLE_KEYS } from "./tabs";

const TAB_ICONS = new Map<TabId, ReactNode>();
let DNS_ICON: ReactNode = null;
for (const group of NAV_GROUPS) {
  for (const item of group.items) {
    if (item.kind === "link" && item.href === "adguard") {
      DNS_ICON = item.icon;
      continue;
    }
    if ("tab" in item) TAB_ICONS.set(item.tab, item.icon);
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
  const { boot } = useShell();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const adguardUrl = boot?.adguard_ui_url || "";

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

  const beforeFirewall = MOBILE_MORE_TABS.filter((id) => id !== "firewall" && id !== "settings");
  const after = MOBILE_MORE_TABS.filter((id) => id === "firewall" || id === "settings");

  const renderTab = (id: TabId) => {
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
          {beforeFirewall.map(renderTab)}
          <li>
            <a
              className={`mobile-more-item${adguardUrl ? "" : " is-disabled"}`}
              href={adguardUrl || undefined}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={!adguardUrl}
              onClick={(e) => {
                if (!adguardUrl) e.preventDefault();
                else onClose();
              }}
            >
              {DNS_ICON}
              <span className="mobile-more-label">{t("nav.dns")}</span>
            </a>
          </li>
          {after.map(renderTab)}
        </ul>
      </div>
    </>
  );
}
