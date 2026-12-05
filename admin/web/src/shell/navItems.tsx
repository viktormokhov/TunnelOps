/** Пункты сайдбара: группы, svg, tab id или внешняя ссылка. */

import type { ReactNode } from "react";

import type { TabId } from "./tabs";

type NavTabItem = {
  kind?: "tab";
  tab: TabId;
  labelKey: string;
  icon: ReactNode;
};

type NavLinkItem = {
  kind: "link";
  href: "adguard";
  labelKey: string;
  icon: ReactNode;
};

export type NavItem = NavTabItem | NavLinkItem;

type NavGroup = {
  labelKey: string;
  items: NavItem[];
};

function Icon({ d }: { d: string }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d={d} />
    </svg>
  );
}

export const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: "nav.monitoring",
    items: [
      {
        tab: "overview",
        labelKey: "nav.overview",
        icon: (
          <Icon d="M4 13h6V3H4v10zm0 8h6v-6H4v6zm10 0h6V11h-6v10zm0-18v6h6V3h-6z" />
        ),
      },
      {
        tab: "routing",
        labelKey: "nav.logs",
        icon: (
          <Icon d="M14 5l2.5 2.5L14 10V7.5c-2.49 0-4.74 1.02-6.36 2.64l1.42 1.42C9.53 9.17 11.68 8.5 14 8.5V10l2.5-2.5L14 5zM5 8.5c-1.38 0-2.5 1.12-2.5 2.5S3.62 13.5 5 13.5 7.5 12.38 7.5 11 6.38 8.5 5 8.5zm0 7c-1.38 0-2.5 1.12-2.5 2.5S3.62 19.5 5 19.5 7.5 18.38 7.5 17 6.38 14.5 5 14.5z" />
        ),
      },
      {
        tab: "traffic",
        labelKey: "nav.traffic",
        icon: (
          <Icon d="M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z" />
        ),
      },
      {
        tab: "geomap",
        labelKey: "nav.geomap",
        icon: (
          <Icon d="M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM15 19l-6-2.11V5l6 2.11V19z" />
        ),
      },
    ],
  },
  {
    labelKey: "nav.config",
    items: [
      {
        tab: "clients",
        labelKey: "nav.clients",
        icon: (
          <Icon d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
        ),
      },
      {
        tab: "exits",
        labelKey: "nav.exits",
        icon: (
          <Icon d="M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z" />
        ),
      },
      {
        tab: "ip-cidr",
        labelKey: "nav.ip",
        icon: (
          <Icon d="M15 9H9v6h6V9zm-2 4h-2v-2h2v2zm8-2h-2V7h-3V5h5v5zm2-4h-5V3h5c1.1 0 2 .9 2 2v2zM3 5h5v2H5v3H3V5zm0 12h2v-3h3v-2H3v5zm18 0v-5h-2v3h-3v2h5zM11 19h2v-5h-2v5z" />
        ),
      },
      {
        tab: "domains",
        labelKey: "nav.domains",
        icon: (
          <Icon d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z" />
        ),
      },
      {
        tab: "geo",
        labelKey: "nav.geo",
        icon: (
          <Icon d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" />
        ),
      },
    ],
  },
  {
    labelKey: "nav.system",
    items: [
      {
        tab: "health",
        labelKey: "nav.server",
        icon: (
          <Icon d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
        ),
      },
      {
        kind: "link",
        href: "adguard",
        labelKey: "nav.dns",
        icon: (
          <Icon d="M12 2l7.5 3.2v5.3c0 4.7-3.1 9-7.5 10.5C7.6 19.5 4.5 15.2 4.5 10.5V5.2L12 2zm0 2.2L6.5 6.5v4c0 3.7 2.4 7.1 5.5 8.4 3.1-1.3 5.5-4.7 5.5-8.4v-4L12 4.2z" />
        ),
      },
      {
        tab: "firewall",
        labelKey: "nav.firewall",
        icon: (
          <Icon d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" />
        ),
      },
      {
        tab: "settings",
        labelKey: "nav.settings",
        icon: (
          <Icon d="M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58a.49.49 0 00.12-.61l-1.92-3.32a.488.488 0 00-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 00-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.49.49 0 00-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
        ),
      },
    ],
  },
];
