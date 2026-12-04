// Client detail card navigation. Classic globals.

const CD_ICO = {
  routes:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.25"/><circle cx="6" cy="18" r="2.25"/><circle cx="18" cy="12" r="2.25"/><path d="M8.3 7.3 15.4 11.1M8.3 16.7 15.4 12.9"/></svg>',
  block:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M7.2 7.2 16.8 16.8"/></svg>',
  sites:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5a4 4 0 0 1 0-5.7l1.8-1.8a4 4 0 0 1 5.7 5.7l-.9.9"/><path d="M14.5 9.5a4 4 0 0 1 0 5.7l-1.8 1.8a4 4 0 1 1-5.7-5.7l.9-.9"/></svg>',
  rate:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M12 13V9.5M12 4.5v1.2M9.5 5.3l.7 1.1M14.5 5.3l-.7 1.1"/></svg>',
  top:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V11M10.5 19V7M16 19v-5M21 19H3"/></svg>',
  dest:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a14 14 0 0 1 0 16M12 4a14 14 0 0 0 0 16"/></svg>',
  cfg:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="16" rx="2"/><path d="M9 9h6M9 12.5h6M9 16h4"/></svg>',
};

function cdNavItem({ id, icon, label, hint, badge, badgeClass, extraClass }) {
  const badgeHtml =
    badge == null
      ? ""
      : `<span class="cd-nav-badge${badgeClass ? ` ${badgeClass}` : ""}">${badge}</span>`;
  return `<button type="button" class="cd-nav-item${extraClass ? ` ${extraClass}` : ""}" id="${id}">
    <span class="cd-nav-ico" aria-hidden="true">${icon}</span>
    <span class="cd-nav-main">
      <span class="cd-nav-label">${label}</span>
      ${hint ? `<span class="cd-nav-hint">${hint}</span>` : ""}
    </span>
    ${badgeHtml}
  </button>`;
}

function cdGroup(title, items) {
  return `<div class="cd-nav-group">
    <h4 class="client-detail-section-title">${title}</h4>
    <div class="client-detail-nav">${items.filter(Boolean).join("")}</div>
  </div>`;
}

function clientDetailPolicyNavHtml({ routesCount, blockCount, siteCount, rate, blockHint }) {
  return [
      cdGroup(t("common.policy"), [
        cdNavItem({
          id: "cd-routes",
          icon: CD_ICO.routes,
          label: t("nav.routes"),
          hint: t("clients.domains_presets"),
          badge: String(routesCount),
          badgeClass: routesCount ? "has-value" : "",
        }),
        cdNavItem({
          id: "cd-block",
          icon: CD_ICO.block,
          label: t("blocks.title"),
          hint: blockHint,
          badge: String(blockCount),
          badgeClass: blockCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-sites",
          icon: CD_ICO.sites,
          label: t("common.sites"),
          hint: t("blocks.domain_list"),
          badge: String(siteCount),
          badgeClass: siteCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-rate",
          icon: CD_ICO.rate,
          label: t("common.limit"),
          hint: rate.limited ? `${rate.text} Mbit/s` : t("clients.no_limit"),
          badge: rate.text,
          badgeClass: rate.limited ? "has-value is-accent" : "",
          extraClass: `rate-limit-open-btn${rate.limited ? " is-limited" : ""}`,
        }),
      ]),
      cdGroup(t("nav.overview"), [
        cdNavItem({
          id: "cd-top",
          icon: CD_ICO.top,
          label: t("clients.top_sites"),
          hint: t("traffic.by_amount"),
        }),
        cdNavItem({
          id: "cd-dest",
          icon: CD_ICO.dest,
          label: t("common.addresses"),
          hint: t("clients.dest_history"),
        }),
      ]),
  ].join("");
}
