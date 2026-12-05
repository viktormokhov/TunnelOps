/** Primary bottom tabs and More-sheet secondary tabs (≤768). */

import type { TabId } from "./tabs";
import { TAB_TITLE_KEYS } from "./tabs";

export const MOBILE_PRIMARY_TABS: TabId[] = [
  "clients",
  "overview",
  "exits",
  "health",
];

export const MOBILE_MORE_TABS: TabId[] = [
  "routing",
  "traffic",
  "geomap",
  "domains",
  "ip-cidr",
  "geo",
  "firewall",
  "settings",
];

export const MOBILE_PRIMARY_SET = new Set<TabId>(MOBILE_PRIMARY_TABS);
export const MOBILE_MORE_SET = new Set<TabId>(MOBILE_MORE_TABS);

export function isMobileMoreTab(tab: TabId): boolean {
  return MOBILE_MORE_SET.has(tab);
}

export function mobileTabLabelKey(tab: TabId): string {
  return TAB_TITLE_KEYS[tab];
}