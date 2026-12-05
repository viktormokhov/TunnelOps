/** Нижняя панель вкладок на телефоне (≤768). */

import type { ReactNode } from "react";

import { t } from "../i18n";
import {
  MOBILE_PRIMARY_TABS,
  mobileTabLabelKey,
} from "./mobileNav";
import { NAV_GROUPS } from "./navItems";
import type { TabId } from "./tabs";

const TAB_ICONS = new Map<TabId, ReactNode>();
for (const group of NAV_GROUPS) {
  for (const item of group.items) {
    if (item.kind === "link" || !("tab" in item)) continue;
    TAB_ICONS.set(item.tab, item.icon);
  }
}

const MORE_ICON = (
  <svg className="nav-icon mobile-tabbar-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="currentColor"
      d="M4 8h4V4H4v4zm6 12h4v-4h-4v4zm-6 0h4v-4H4v4zm0-6h4v-4H4v4zm6 0h4v-4h-4v4zm6-10v4h4V4h-4zm0 6v4h4v-4h-4zm0 6v4h4v-4h-4z"
    />
  </svg>
);

type Props = {
  tab: TabId;
  moreOpen: boolean;
  moreActive: boolean;
  onTab: (tab: TabId) => void;
  onMore: () => void;
};

export function MobileTabBar({
  tab,
  moreOpen,
  moreActive,
  onTab,
  onMore,
}: Props) {
  return (
    <nav className="mobile-tabbar" aria-label={t("nav.menu")}>
      {MOBILE_PRIMARY_TABS.map((id) => {
        const active = tab === id;
        return (
          <button
            key={id}
            type="button"
            className={`mobile-tabbar-btn${active ? " is-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => onTab(id)}
          >
            {TAB_ICONS.get(id)}
            <span className="mobile-tabbar-label">{t(mobileTabLabelKey(id))}</span>
          </button>
        );
      })}
      <button
        type="button"
        className={`mobile-tabbar-btn${moreActive ? " is-active" : ""}`}
        aria-expanded={moreOpen}
        aria-haspopup="dialog"
        onClick={onMore}
      >
        {MORE_ICON}
        <span className="mobile-tabbar-label">{t("nav.more")}</span>
      </button>
    </nav>
  );
}