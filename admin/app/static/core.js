// Split from app.js monolith — classic globals, load order matters.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let routingOffset = 0;
let refreshTimer = null;
let dashboardTimer = null;
let dashboardData = null;
let trafficPeriod = "day";
let trafficData = null;
let blockModalVpn = null;
let blockModalSelection = new Set();
let rateLimitModalVpn = null;

let routingSettings = {
  default_exit: "",
  domain_routes: [],
  ip_cidr_routes: [],
  custom_exits: [],
  exits: [],
  route_choices: [],
};
let ipCidrRouteEditIdx = null;
let routingFacets = { client: [], route: [], type: [], source_real: [], source_vpn: [] };
let routingSearchTimer = null;
let routingFacetsDate = "";
const routingColFilters = {
  client: new Set(),
  route: new Set(),
  type: new Set(),
  source_real: new Set(),
  source_vpn: new Set(),
};
const clientsColFilters = {
  amnezia: new Set(),
  vpn_ip: new Set(),
  real_ip: new Set(),
  exit: new Set(),
};
const trafficIfaceFilters = new Set();
const trafficClientFilters = new Set();
const trafficClientSort = { key: "total", dir: "desc" };
let openColFilter = null;
let clientEnabledState = new Map();
let sitesModalVpn = null;
let sitesModalPeriod = "day";
let destModalVpn = null;
let destModalAddresses = [];
let destModalPage = 0;
const DEST_MODAL_PAGE_SIZE = 20;
let clientConfigModalId = null;
let clientConfigModalName = "";
let clientConfigModalData = null;
let clientConfigFormat = "vpn";

let clientsSettings = {
  clients: [],
  aliases: [],
  blocks: [],
  site_blocks: [],
  client_exits: [],
  rate_limits: [],
  disabled: [],
  block_catalog: [],
  ndpi_catalog: [],
  route_choices: [],
  default_exit: "",
};

const clientBlocksState = new Map();
const clientSiteBlocksState = new Map();
const clientExitsState = new Map();
const clientAllTrafficState = new Set();
const clientRateLimitsState = new Map();

let siteBlockModalVpn = null;
window.clientRoutesState = window.clientRoutesState || new Map();
let siteBlockModalList = [];

const ROUTE_LABELS = {
  direct: "Direct",
  "": "По умолчанию",
};

const BUILTIN_EXITS = [];

function fallbackExitId() {
  if (routingSettings.default_exit) return routingSettings.default_exit;
  const first = (routingSettings.custom_exits || [])[0];
  return (first && first.id) || "";
}

const VALID_TABS = new Set(["overview","routing","traffic","clients","exits","ip-cidr","domains","geo","health","settings"]);

const CATEGORY_TO_NDPI = {
  bittorrent: "bittorrent",
  edonkey: "edonkey",
  direct_connect: "directconnect",
  quic: "quic",
  tor: "tor",
};

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showError(msg) {
  const el = $("#app-error");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function clearError() {
  const el = $("#app-error");
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

window.routeLabel = function routeLabel(route) {
  if (!route) return "По умолчанию";
  const fromRouting = (routingSettings.exits || []).find((ex) => ex.id === route);
  if (fromRouting) return fromRouting.label;
  const fromDashboard = (dashboardData?.exits || []).find((ex) => ex.id === route);
  if (fromDashboard) return fromDashboard.label;
  const fromClients = (clientsSettings.route_choices || []).find((ex) => ex.id === route);
  if (fromClients) return fromClients.label;
  return ROUTE_LABELS[route] || route;
}

function exitColor(id) {
  if (!id || id === "direct" || id === "reject") return "";
  const ex = (routingSettings.exits || []).find((e) => e.id === id);
  return (ex && ex.color) || (routingSettings.exit_colors || {})[id] || "";
}
function hexToRgba(hex, alpha) {
  const h = String(hex || "").replace("#", "").trim();
  if (h.length !== 6) return `rgba(148,163,184,${alpha})`;
  const n = parseInt(h, 16);
  return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${alpha})`;
}

function routeBadgeClass(route) {
  if (!route || route === "direct") return "direct";
  if (route === "reject" || route === "block") return "pending";
  return "tunnel";
}

function renderRouteBadge(route) {
  const color = exitColor(route);
  if (color) {
    return `<span class="route-badge route-badge-colored" style="--exit-color:${escHtml(color)};background:${hexToRgba(color,0.18)};color:${escHtml(color)}"><i class="dot" style="background:${escHtml(color)}"></i>${escHtml(routeLabel(route))}</span>`;
  }
  const cls = routeBadgeClass(route);
  const dotCls = cls === "pending" ? "direct" : cls;
  return `<span class="route-badge ${cls}"><i class="dot ${dotCls}"></i>${escHtml(routeLabel(route))}</span>`;
}

function updateRouteLegend() {
  const legend = $("#routing-legend");
  if (!legend) return;
  const exits = routingSettings.exits || [];
  const parts = exits.map((ex) => {
    const color = exitColor(ex.id) || ex.color || "#94a3b8";
    return `<span class="legend-exit"><i class="dot" style="background:${escHtml(color)}"></i> ${escHtml(ex.label)}</span>`;
  });
  parts.push(`<span class="legend-exit"><i class="dot direct"></i> Direct</span>`);
  legend.innerHTML = parts.join(" ");
}


const FILTER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z"/></svg>';

function closeColFilterPopover() {
  if (openColFilter) {
    openColFilter.classList.add("hidden");
    openColFilter = null;
  }
}

function updateFilterButtonState(tableId, key, selected) {
  const btn = document.querySelector(`#${tableId} .col-filter-btn[data-filter="${key}"]`);
  if (btn) btn.classList.toggle("is-active", selected.size > 0);
}

function renderColFilterTh(tableId, key, label, facets, selected, onChange) {
  const active = selected.size > 0 ? " is-active" : "";
  return `<th data-col-filter="${key}">
    <div class="th-filter">
      <span>${label}</span>
      <button type="button" class="col-filter-btn${active}" data-table="${tableId}" data-filter="${key}" aria-label="Фильтр: ${label}">${FILTER_ICON}</button>
    </div>
    <div class="col-filter-popover hidden" data-table="${tableId}" data-filter="${key}">
      <div class="col-filter-actions">
        <button type="button" data-action="all" data-table="${tableId}" data-filter="${key}">Все</button>
        <button type="button" data-action="none" data-table="${tableId}" data-filter="${key}">Сброс</button>
      </div>
      ${(facets || []).map((item) => {
        const value = escHtml(item.value);
        const display = escHtml(item.label || item.value);
        const checked = selected.has(item.value) ? "checked" : "";
        const count = item.count != null ? `<span class="col-filter-count">${item.count}</span>` : "";
        return `<label class="col-filter-option"><input type="checkbox" data-table="${tableId}" data-filter="${key}" value="${value}" ${checked}><span>${display}</span>${count}</label>`;
      }).join("")}
    </div>
  </th>`;
}

function bindColFilterHeaders(tableId, onChange) {
  const table = document.getElementById(tableId);
  if (!table) return;
  $$(".col-filter-btn", table).forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = btn.dataset.filter;
      const pop = table.querySelector(`.col-filter-popover[data-filter="${key}"]`);
      if (!pop) return;
      if (openColFilter === pop) {
        closeColFilterPopover();
        return;
      }
      closeColFilterPopover();
      pop.classList.remove("hidden");
      openColFilter = pop;
    });
  });
  $$('.col-filter-popover input[type="checkbox"]', table).forEach((input) => {
    input.addEventListener("change", () => onChange(input.dataset.filter, input.value, input.checked));
  });
  $$(".col-filter-actions button", table).forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.filter;
      const facets = getFacetsForTable(tableId, key);
      if (btn.dataset.action === "all") {
        facets.forEach((item) => getFilterSet(tableId, key).add(item.value));
      } else {
        getFilterSet(tableId, key).clear();
      }
      syncFilterCheckboxes(tableId, key);
      updateFilterButtonState(tableId, key, getFilterSet(tableId, key));
      onChange(key);
      closeColFilterPopover();
    });
  });
}

function getFilterSet(tableId, key) {
  if (tableId === "routing-table") return routingColFilters[key];
  if (tableId === "clients-table") return clientsColFilters[key];
  if (tableId === "traffic-interfaces-table") return trafficIfaceFilters;
  if (tableId === "traffic-clients-table") return trafficClientFilters;
  return new Set();
}

function getFacetsForTable(tableId, key) {
  if (tableId === "routing-table") return routingFacets[key] || [];
  if (tableId === "clients-table") return buildClientsFacets(key);
  if (tableId === "traffic-interfaces-table") return buildTrafficIfaceFacets();
  if (tableId === "traffic-clients-table") return buildTrafficClientFacets();
  return [];
}

function syncFilterCheckboxes(tableId, key) {
  const selected = getFilterSet(tableId, key);
  const table = document.getElementById(tableId);
  if (!table) return;
  $$(`.col-filter-popover[data-filter="${key}"] input[type="checkbox"]`, table).forEach((input) => {
    input.checked = selected.has(input.value);
  });
}

function buildClientsFacets(key) {
  const counter = new Map();
  for (const row of clientsSettings.clients || []) {
    let value = "";
    if (key === "amnezia") value = row.amnezia_name || row.display_name || "";
    else if (key === "vpn_ip") value = row.vpn_ip || "";
    else if (key === "real_ip") value = row.real_ip || "";
    else if (key === "exit") value = clientExitsState.get(row.vpn_ip) || "";
    if (!value) continue;
    counter.set(value, (counter.get(value) || 0) + 1);
  }
  return [...counter.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function buildTrafficIfaceFacets() {
  const rows = trafficData?.interfaces || [];
  return rows.map((row) => ({
    value: row.label || row.id,
    count: row.periods?.[trafficPeriod]?.total || row.current?.total || 0,
  }));
}

function buildTrafficClientFacets() {
  const rows = trafficData?.clients || [];
  return rows.map((row) => ({
    value: row.name || row.vpn_ip,
    count: row.periods?.[trafficPeriod]?.total || row.current?.total || 0,
  }));
}

function routingLiveForDate() {
  const day = $("#routing-date").value || todayIso();
  return day === todayIso();
}

function effectiveRoutingLive(opts = {}) {
  if (routingLiveForDate()) return true;
  return opts.live !== false;
}

function renderRoutingHead() {
  const row = $("#routing-head-row");
  row.innerHTML =
    "<th>Время (MSK)</th>" +
    renderColFilterTh("routing-table", "client", "Клиент", routingFacets.client, routingColFilters.client) +
    renderColFilterTh(
      "routing-table",
      "source_real",
      "IP клиента",
      routingFacets.source_real?.length ? routingFacets.source_real : routingFacets.source_vpn,
      routingColFilters.source_real,
    ) +
    "<th>Назначение</th><th>DNS</th>" +
    renderColFilterTh("routing-table", "type", "Тип", routingFacets.type, routingColFilters.type) +
    renderColFilterTh("routing-table", "route", "Маршрут", routingFacets.route, routingColFilters.route);
  bindColFilterHeaders("routing-table", (key, value, checked) => {
    if (value !== undefined) {
      if (checked) routingColFilters[key].add(value);
      else routingColFilters[key].delete(value);
      updateFilterButtonState("routing-table", key, routingColFilters[key]);
    }
    loadRouting({ resetOffset: true, live: false });
  });
}

function clientsColumnLabel() {
  const all = clientsSettings.clients || [];
  const total = all.length;
  const filtered = all.filter(clientMatchesFilters).length;
  if (!total) return "Клиент (0)";
  if (filtered === total) return `Клиент (${total})`;
  return `Клиент (${filtered}/${total})`;
}

function renderClientsHead() {
  const row = $("#clients-head-row");
  row.innerHTML =
    renderColFilterTh("clients-table", "amnezia", clientsColumnLabel(), buildClientsFacets("amnezia"), clientsColFilters.amnezia) +
    "<th>Тип</th>" +
    "<th>Handshake</th>" +
    renderColFilterTh("clients-table", "vpn_ip", "VPN IP", buildClientsFacets("vpn_ip"), clientsColFilters.vpn_ip) +
    renderColFilterTh("clients-table", "real_ip", "Реальный IP", buildClientsFacets("real_ip"), clientsColFilters.real_ip) +
    "<th>Статус</th>";
  bindColFilterHeaders("clients-table", (key, value, checked) => {
    if (value !== undefined) {
      if (checked) clientsColFilters[key].add(value);
      else clientsColFilters[key].delete(value);
      updateFilterButtonState("clients-table", key, clientsColFilters[key]);
      renderClientsBody();
      const label = document.querySelector('#clients-table th[data-col-filter="amnezia"] .th-filter > span');
      if (label) label.textContent = clientsColumnLabel();
      return;
    }
    renderClientsTable();
  });
}

function trafficSortMark(key) {
  if (trafficClientSort.key !== key) return '<span class="sort-mark">↕</span>';
  return trafficClientSort.dir === "asc"
    ? '<span class="sort-mark is-active">↑</span>'
    : '<span class="sort-mark is-active">↓</span>';
}

function trafficClientPeriodStats(row) {
  return row.periods?.[trafficPeriod] || row.current || { rx: 0, tx: 0, total: 0 };
}

function sortTrafficClients(clients) {
  const key = trafficClientSort.key;
  const dir = trafficClientSort.dir === "asc" ? 1 : -1;
  return [...clients].sort((a, b) => {
    if (key === "client") {
      return dir * String(a.name || "").localeCompare(String(b.name || ""), "ru");
    }
    if (key === "vpn_ip") {
      return dir * String(a.vpn_ip || "").localeCompare(String(b.vpn_ip || ""), "en", { numeric: true });
    }
    const pa = trafficClientPeriodStats(a);
    const pb = trafficClientPeriodStats(b);
    return dir * ((Number(pa[key]) || 0) - (Number(pb[key]) || 0));
  });
}

function renderTrafficHeads() {
  $("#traffic-interfaces-head").innerHTML =
    renderColFilterTh("traffic-interfaces-table", "iface", "Интерфейс", buildTrafficIfaceFacets(), trafficIfaceFilters) +
    "<th>↓ Получено</th><th>↑ Отправлено</th><th>Всего</th>";
  $("#traffic-clients-head").innerHTML =
    renderColFilterTh("traffic-clients-table", "client", "Клиент", buildTrafficClientFacets(), trafficClientFilters) +
    `<th class="th-sortable" data-sort="vpn_ip">VPN IP${trafficSortMark("vpn_ip")}</th>` +
    `<th class="th-sortable" data-sort="rx">↓ Получено${trafficSortMark("rx")}</th>` +
    `<th class="th-sortable" data-sort="tx">↑ Отправлено${trafficSortMark("tx")}</th>` +
    `<th class="th-sortable" data-sort="total">Всего${trafficSortMark("total")}</th>`;
  $$("#traffic-clients-head .th-sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (trafficClientSort.key === key) trafficClientSort.dir = trafficClientSort.dir === "asc" ? "desc" : "asc";
      else {
        trafficClientSort.key = key;
        trafficClientSort.dir = key === "vpn_ip" ? "asc" : "desc";
      }
      renderTrafficTables();
    });
  });
  bindColFilterHeaders("traffic-interfaces-table", (key, value, checked) => {
    if (value !== undefined) {
      if (checked) trafficIfaceFilters.add(value);
      else trafficIfaceFilters.delete(value);
      updateFilterButtonState("traffic-interfaces-table", key, trafficIfaceFilters);
    }
    renderTrafficTables();
  });
  bindColFilterHeaders("traffic-clients-table", (key, value, checked) => {
    if (value !== undefined) {
      if (checked) trafficClientFilters.add(value);
      else trafficClientFilters.delete(value);
      updateFilterButtonState("traffic-clients-table", key, trafficClientFilters);
    }
    renderTrafficTables();
  });
}

function tunnelStatusBadge(status) {
  if (!status || !status.up) {
    return '<span class="tunnel-status down">нет</span>';
  }
  const hs = status.latest_handshake ? escHtml(status.latest_handshake) : "up";
  const title = [status.latest_handshake, status.endpoint].filter(Boolean).join(" · ");
  return `<span class="tunnel-status up" title="${escHtml(title)}">${hs}</span>`;
}

function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 ** 3) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (v < 1024 ** 4) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  return `${(v / 1024 ** 4).toFixed(2)} TB`;
}

function formatHandshakeAge(sec) {
  if (sec == null || sec === undefined) return { text: "нет", cls: "off" };
  if (sec <= 180) {
    if (sec < 60) return { text: `${sec} с`, cls: "ok" };
    return { text: `${Math.floor(sec / 60)} мин`, cls: "ok" };
  }
  if (sec < 3600) return { text: `${Math.floor(sec / 60)} мин`, cls: "stale" };
  if (sec < 86400) return { text: `${Math.floor(sec / 3600)} ч`, cls: "stale" };
  return { text: `${Math.floor(sec / 86400)} д`, cls: "stale" };
}

function formatHandshakeTimestamp(unix) {
  if (!unix) return "";
  try {
    return new Date(unix * 1000).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function renderHandshakeCell(ageSec, unix) {
  const hs = formatHandshakeAge(ageSec);
  if (hs.text !== "нет") {
    const ts = formatHandshakeTimestamp(unix);
    const title = ts ? `Последний handshake: ${ts}` : "";
    return `<span class="handshake-age ${hs.cls}"${title ? ` title="${escHtml(title)}"` : ""}>${hs.text}</span>`;
  }
  if (unix) {
    const ts = formatHandshakeTimestamp(unix);
    return `<span class="handshake-age off" title="Последний handshake: ${escHtml(ts)}">нет · ${escHtml(ts)}</span>`;
  }
  return '<span class="handshake-age off">нет</span>';
}

function renderClientRealIpCell(row) {
  if (row.real_ip) {
    return `<code class="source-ip">${escHtml(row.real_ip)}</code>`;
  }
  const age = row.handshake_age_sec;
  if (age != null && age !== undefined) {
    const hs = formatHandshakeAge(age);
    const ts = formatHandshakeTimestamp(row.latest_handshake_unix);
    const title = ts ? `Последний handshake: ${ts}` : "";
    return `<span class="client-real-offline"${title ? ` title="${escHtml(title)}"` : ""}>
      <span class="muted">нет</span>
      <span class="handshake-age ${hs.cls}">${escHtml(hs.text)} назад</span>
    </span>`;
  }
  return '<span class="muted">нет handshake</span>';
}

const TF_ICONS = {
  clients: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5C15 14.17 10.33 13 8 13zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>',
  gateway: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V8l8 5 8-5v10zm-8-7L4 6h16l-8 5z"/></svg>',
  internet: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>',
};

function isDashboardClientOnline(client) {
  if (client.enabled === false) return false;
  const age = client.handshake_age_sec;
  if (age == null || age === undefined) return false;
  return age < 300;
}

function trafficFlowIntensity(totalBytes, onlineCount) {
  if (!onlineCount) return "idle";
  if (totalBytes > 500 * 1024 * 1024) return "high";
  if (totalBytes > 50 * 1024 * 1024) return "medium";
  return "low";
}

function tfLinkSvg(kind, opts = {}) {
  const dim = opts.dim ? " is-dim" : "";
  let d = "M4,20 L116,20";
  let flowClass = "tf-path-flow--in";
  if (kind === "merge") {
    flowClass = "tf-path-flow--out-merge";
  }
  return `<svg viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true">
    <path class="tf-path-base" d="${d}"/>
    <path class="tf-path-flow ${flowClass}${dim}" d="${d}"/>
  </svg>`;
}

function tfForkSvg(activeFlags) {
  const flags = Array.isArray(activeFlags) && activeFlags.length ? activeFlags : [true];
  const n = flags.length;
  const paths = [];
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? 20 : 6 + (28 * i) / Math.max(n - 1, 1);
    const d = `M4,20 C42,20 52,${y.toFixed(1)} 116,${y.toFixed(1)}`;
    const dim = flags[i] ? "" : " is-dim";
    const flow = "tf-path-flow--out-exit";
    paths.push(`<path class="tf-path-base" d="${d}"/>`);
    paths.push(`<path class="tf-path-flow ${flow}${dim}" d="${d}"/>`);
  }
  return `<svg viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true">${paths.join("")}</svg>`;
}

function tfGwConnector() {
  return `<div class="tf-gw-connector" aria-hidden="true">
    <div class="tf-gw-connector-line"></div>
    <span class="tf-gw-connector-arrow">▼</span>
  </div>`;
}

let tfBypassLayoutBound = false;
let tfBypassLayoutFrame = 0;
let tfBypassLastPath = "";

function tfDirectBypassMarkup(isLive) {
  const dim = isLive ? "" : " is-dim";
  return `<path class="tf-path-base tf-direct-path-base" d=""/>
    <path class="tf-path-flow tf-path-flow--direct tf-direct-path-flow${dim}" d=""/>`;
}

function positionTrafficDirectBypass() {
  const wrap = document.querySelector("#traffic-flow-diagram .tf-flow-wrap");
  if (!wrap) return;
  const gw = wrap.querySelector(".tf-node-gateway");
  const net = wrap.querySelector(".tf-node-internet");
  const svg = wrap.querySelector(".tf-direct-bypass-svg");
  const pathBase = wrap.querySelector(".tf-direct-path-base");
  const pathFlow = wrap.querySelector(".tf-direct-path-flow");
  if (!gw || !net || !svg || !pathBase || !pathFlow) return;

  const wrapRect = wrap.getBoundingClientRect();
  if (wrapRect.width < 1 || wrapRect.height < 1) return;

  const gwRect = gw.getBoundingClientRect();
  const netRect = net.getBoundingClientRect();
  const directRow = gw.querySelector(".tf-gw-policy-direct");
  const startRect = directRow ? directRow.getBoundingClientRect() : gwRect;

  const x1 = gwRect.right - wrapRect.left - 1;
  const y1 = startRect.top + startRect.height / 2 - wrapRect.top;
  const x2 = netRect.left - wrapRect.left + 3;
  const y2 = netRect.top + netRect.height / 2 - wrapRect.top;

  const dx = Math.max(24, x2 - x1);
  const exits = wrap.querySelector(".tf-node-exits");
  let cy = Math.max(y1, y2) + Math.min(96, Math.max(44, dx * 0.22 + 32));
  if (exits) {
    const exitsBottom = exits.getBoundingClientRect().bottom - wrapRect.top;
    cy = Math.max(cy, exitsBottom + 32);
  }
  const cx1 = x1 + dx * 0.33;
  const cx2 = x1 + dx * 0.67;
  const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy.toFixed(1)} ${cx2.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  if (d === tfBypassLastPath) return;
  tfBypassLastPath = d;

  pathBase.setAttribute("d", d);
  pathFlow.setAttribute("d", d);

  svg.setAttribute("viewBox", `0 0 ${Math.ceil(wrapRect.width)} ${Math.ceil(wrapRect.height)}`);
  svg.setAttribute("preserveAspectRatio", "none");
}

function scheduleTrafficBypassLayout() {
  if (tfBypassLayoutFrame) cancelAnimationFrame(tfBypassLayoutFrame);
  tfBypassLayoutFrame = requestAnimationFrame(() => {
    tfBypassLayoutFrame = 0;
    positionTrafficDirectBypass();
  });
}

function ensureTrafficBypassLayout() {
  scheduleTrafficBypassLayout();
  if (tfBypassLayoutBound) return;
  tfBypassLayoutBound = true;
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(scheduleTrafficBypassLayout, 150);
  });
  const root = $("#traffic-flow-diagram");
  if (root && typeof ResizeObserver !== "undefined") {
    let roTimer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(roTimer);
      roTimer = setTimeout(scheduleTrafficBypassLayout, 150);
    });
    ro.observe(root);
  }
}

function renderGatewayInner(opts) {
  const {
    isLive,
    onlineCount,
    clientCount,
    defaultExitLabel,
    exitsHealthy,
    exitsTotal,
    trafficHint,
    policy,
  } = opts;
  const liveCls = isLive ? " is-active" : "";
  const peersMeta = isLive
    ? `${onlineCount} peer${onlineCount === 1 ? "" : "s"} онлайн`
    : `${clientCount} peer${clientCount === 1 ? "" : "s"} в пуле`;
  const exitMeta = exitsTotal
    ? `${exitsHealthy}/${exitsTotal} exit OK · default ${defaultExitLabel}`
    : "exit: —";
  const geo = policy?.geo_blocked ?? 0;
  const cidrCnt = policy?.ip_cidr_routes ?? 0;
  const domainCnt = policy?.domain_routes ?? 0;
  const clientRoutes = policy?.client_routes ?? 0;
  const policyCounts = [
    geo ? `geo ${geo}` : "",
    cidrCnt ? `cidr ${cidrCnt}` : "",
    domainCnt ? `domain ${domainCnt}` : "",
    clientRoutes ? `client ${clientRoutes}` : "",
  ].filter(Boolean).join(" · ") || "geo-only";
  return `<div class="tf-gateway-stack">
    <div class="tf-gw-layer tf-gw-awg${liveCls}">
      <span class="tf-gw-layer-name">awg0 · wg-plain</span>
      <span class="tf-gw-layer-desc">Amnezia :997 · WG :995 · VPN pool from config</span>
      <span class="tf-gw-layer-meta${isLive ? "" : " muted-meta"}">${escHtml(peersMeta)}</span>
    </div>
    ${tfGwConnector()}
    <div class="tf-gw-layer tf-gw-route tf-gw-singbox${liveCls}">
      <span class="tf-gw-layer-name">sing-box · policy</span>
      <div class="tf-gw-policy">
        <div class="tf-gw-policy-line tf-gw-policy-tunnel">
          <span class="tf-gw-policy-tag tunnel"><i class="dot tunnel"></i>туннель</span>
          <span class="tf-gw-policy-match">geo-blocked · IP CIDR · domain · client routes</span>
          <span class="tf-gw-policy-count">${escHtml(policyCounts)}</span>
          <span class="tf-gw-policy-dest">→ exit (${escHtml(defaultExitLabel)})</span>
        </div>
        <div class="tf-gw-policy-line tf-gw-policy-direct">
          <span class="tf-gw-policy-tag direct"><i class="dot direct"></i>direct</span>
          <span class="tf-gw-policy-match">.ru / .su / .рф и остальное</span>
          <span class="tf-gw-policy-dest">→ интернет напрямую</span>
        </div>
      </div>
    </div>
    ${tfGwConnector()}
    <div class="tf-gw-layer tf-gw-tun${liveCls}">
      <span class="tf-gw-layer-name">tun0</span>
      <span class="tf-gw-layer-desc">только туннельный трафик</span>
      <span class="tf-gw-layer-meta${isLive ? "" : " muted-meta"}">${escHtml(exitMeta)}</span>
    </div>
    <span class="tf-node-badge${isLive ? " live" : ""}" style="margin-top:0.45rem;align-self:center">${escHtml(trafficHint)}</span>
  </div>`;
}

function renderTrafficFlow(data) {
  const root = $("#traffic-flow-diagram");
  const legend = $("#traffic-flow-legend");
  if (!root || !data) return;

  const clients = data.clients || [];
  const allExits = data.exits || [];
  const tunnelExits = allExits.filter((ex) => ex && ex.id && ex.id !== "direct" && ex.id !== "reject");
  const defaultExit = data.default_exit || fallbackExitId();
  const onlineClients = clients.filter(isDashboardClientOnline);
  const totalTraffic = clients.reduce((sum, row) => sum + (Number(row.traffic_day_total) || 0), 0);
  const intensity = trafficFlowIntensity(totalTraffic, onlineClients.length);
  const isLive = onlineClients.length > 0;
  const trafficHint = totalTraffic
    ? `↓↑ ${formatBytes(totalTraffic)} за день`
    : "трафик за день: —";

  const exitUsage = {};
  clients.forEach((row) => {
    const route = row.client_exit || defaultExit;
    if (!route || route === "direct" || route === "reject") return;
    exitUsage[route] = (exitUsage[route] || 0) + 1;
  });

  const shownExits = tunnelExits.length ? tunnelExits : [

  ];
  const exitChips = shownExits.map((ex) => {
    const isDefault = ex.id === defaultExit;
    const users = exitUsage[ex.id] || 0;
    const active = isDefault || users > 0;
    const dotCls = routeBadgeClass(ex.id);
    const statusCls = ex.healthy ? "ok" : "bad";
    const statusText = ex.healthy ? "OK" : "down";
    const usersHint = users ? `${users} клиент.` : "";
    const chipColor = exitColor(ex.id) || ex.color || "";
    return `<div class="tf-exit-chip tf-route-${ex.id}${active ? " is-active" : ""}${isDefault ? " is-default" : ""}${ex.healthy === false ? " is-down" : ""}"${chipColor ? ` style="--exit-color:${escHtml(chipColor)};border-color:${escHtml(chipColor)}"` : ""}>
      <span class="tf-exit-name">${escHtml(ex.label || routeLabel(ex.id))}</span>
      <span class="tf-exit-status ${statusCls}">${statusText}${usersHint ? ` · ${usersHint}` : ""}</span>
    </div>`;
  }).join("");

  const forkActive = shownExits.map((ex) => ex.id === defaultExit || (exitUsage[ex.id] || 0) > 0);

  root.innerHTML = `<div class="tf-flow-wrap tf-intensity-${intensity}">
    <div class="tf-pipeline">
      <div class="tf-node tf-node-clients${isLive ? " is-live" : ""}">
        <div class="tf-node-icon">${TF_ICONS.clients}</div>
        <div class="tf-node-label">VPN</div>
        <div class="tf-node-sublabel">AWG · awg0</div>
        <span class="tf-node-badge${isLive ? " live" : ""}">${onlineClients.length} / ${clients.length} онлайн</span>
      </div>
      <div class="tf-link tf-link-in">${tfLinkSvg("in")}</div>
      <div class="tf-node tf-node-gateway${isLive ? " is-live" : ""}">
        <div class="tf-node-label">Шлюз · Enter</div>
        ${renderGatewayInner({
          isLive,
          onlineCount: onlineClients.length,
          clientCount: clients.length,
          defaultExitLabel: routeLabel(defaultExit),
          exitsHealthy: data.exits_healthy || 0,
          exitsTotal: data.exits_total || 0,
          trafficHint,
          policy: data.routing_policy || {},
        })}
      </div>
      <div class="tf-link tf-link-fork">${tfForkSvg(forkActive)}</div>
      <div class="tf-node tf-node-exits">
        <div class="tf-exits-stack">${exitChips}</div>
      </div>
      <div class="tf-link tf-link-merge">${tfLinkSvg("merge")}</div>
      <div class="tf-node tf-node-internet${isLive ? " is-live" : ""}">
        <div class="tf-node-icon">${TF_ICONS.internet}</div>
        <div class="tf-node-label">Интернет</div>
        <div class="tf-node-sublabel">tunnel + direct</div>
      </div>
    </div>
    <svg class="tf-direct-bypass-svg" aria-hidden="true">${tfDirectBypassMarkup(isLive)}</svg>
  </div>`;

  tfBypassLastPath = "";
  ensureTrafficBypassLayout();

  if (legend) {
    const defLabel = escHtml(routeLabel(defaultExit));
    legend.innerHTML =
      `<span class="tf-legend-item"><span class="tf-legend-dot" style="background:var(--accent)"></span> вход WG</span>` +
      `<span class="tf-legend-item"><span class="tf-legend-dot" style="background:var(--tunnel)"></span> geo/cidr/domain → туннель</span>` +
      `<span class="tf-legend-item"><span class="tf-legend-dot" style="background:var(--direct)"></span> остальное → direct</span>` +
      `<span class="muted">default exit: ${defLabel}</span>`;
  }
}

function renderDashboardExits(exits) {
  const tbody = $("#dashboard-exits-body");
  if (!tbody) return;
  if (!exits.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted">Нет выходных нод</td></tr>';
    return;
  }
  tbody.innerHTML = exits.map((ex) => {
    const hs = ex.latest_handshake
      ? { text: ex.latest_handshake, cls: ex.healthy ? "ok" : "stale" }
      : formatHandshakeAge(ex.handshake_age_sec);
    const endpoint = ex.endpoint ? escHtml(ex.endpoint) : "—";
    const proto = String(ex.protocol || "awg").toLowerCase();
    const protoLabel = ({
      awg: "AWG",
      amneziawg: "AWG",
      wireguard: "WG",
      "vless-reality": "VLESS",
    })[proto] || proto.toUpperCase();
    let port = "—";
    if (ex.listen_port || ex.port) port = String(ex.listen_port || ex.port);
    else if (ex.endpoint && String(ex.endpoint).includes(":")) {
      const ep = String(ex.endpoint);
      const m = ep.match(/:(\d+)$/);
      if (m) port = m[1];
    }
    const transport = (() => {
      const t = (ex.transport || ex.network || "").toString().toUpperCase();
      if (t) return t;
      if (proto === "vless-reality" || proto === "vless" || proto === "hysteria2" || proto === "tuic") return "TCP";
      return "UDP";
    })();
    const status = ex.healthy
      ? '<span class="health-pill ok health-pill-sm">OK</span>'
      : '<span class="health-pill bad health-pill-sm">down</span>';
    const failClosed = ex.unhealthy_routing
      ? ' <span class="health-pill bad health-pill-sm" title="Туннельный трафик: reject">fc</span>'
      : "";
    const rowClass = ex.healthy ? "" : "is-down";
    return `<tr class="${rowClass}">
      <td data-label="Нода"><span class="exit-node-name">${escHtml(ex.label)}</span> <code class="exit-node-iface">${escHtml(ex.interface)}</code></td>
      <td data-label="Тип"><span class="exit-proto-badge">${escHtml(protoLabel)}</span></td>
      <td data-label="Порт"><code>${escHtml(port)}</code></td>
      <td data-label="Транспорт"><code>${escHtml(transport)}</code></td>
      <td data-label="Статус">${status}${failClosed}</td>
      <td data-label="Handshake"><span class="handshake-age ${hs.cls}">${escHtml(hs.text)}</span></td>
      <td data-label="Endpoint"><code class="exit-node-endpoint">${endpoint}</code></td>
    </tr>`;
  }).join("");
}

function fillRouteTestClients(clients) {
  const sel = $("#route-test-client");
  const picker = $("#route-test-client-picker");
  const rows = (clients || dashboardData?.clients || clientsSettings.clients || []).filter((r) => r.vpn_ip);
  const prev = (sel?.dataset.selectedValue ?? sel?.value ?? "");
  if (sel) {
    sel.innerHTML = ['<option value="">Без клиента (глобально)</option>']
      .concat(rows.map((r) => {
        const name = r.name || r.display_name || r.amnezia_name || r.vpn_ip;
        return `<option value="${escHtml(r.vpn_ip)}">${escHtml(name)} · ${escHtml(r.vpn_ip)}</option>`;
      }))
      .join("");
    sel.value = prev;
    sel.dataset.selectedValue = prev;
  }
  if (!picker) return;
  const current = sel?.value || "";
  const currentRow = rows.find((r) => r.vpn_ip === current);
  const label = currentRow
    ? `${currentRow.name || currentRow.display_name || currentRow.amnezia_name || current} · ${current}`
    : "Без клиента (глобально)";
  const items = [
    { value: "", name: "Без клиента (глобально)", meta: "глобальные правила", type: "" },
    ...rows.map((r) => ({
      value: r.vpn_ip,
      name: r.name || r.display_name || r.amnezia_name || r.vpn_ip,
      meta: r.vpn_ip,
      type: r.tunnel_type === "wireguard" ? "WG" : "Amnezia",
    })),
  ];
  const wasOpen = picker.classList.contains("is-open");
  picker.innerHTML = `
    <button type="button" class="rt-select-trigger" id="route-test-client-trigger" aria-haspopup="listbox" aria-expanded="${wasOpen}">
      <span class="rt-select-label">${escHtml(label)}</span>
      <span class="rt-select-caret" aria-hidden="true"></span>
    </button>
    <div class="rt-select-menu${wasOpen ? "" : " hidden"}" id="route-test-client-menu" role="listbox">
      ${items.map((it) => `
        <button type="button" class="rt-select-option${it.value === current ? " is-active" : ""}" role="option" data-value="${escHtml(it.value)}" aria-selected="${it.value === current}">
          <span class="rt-select-option-main">
            ${it.type ? `<span class="health-pill health-pill-sm ${it.type === "WG" ? "tunnel-wg" : "tunnel-awg"}">${it.type}</span>` : `<span class="rt-select-globe">◎</span>`}
            <span class="rt-select-name">${escHtml(it.name)}</span>
          </span>
          <span class="rt-select-meta">${escHtml(it.meta)}</span>
        </button>`).join("")}
    </div>`;
  if (wasOpen) picker.classList.add("is-open");
  else picker.classList.remove("is-open");

  const trigger = $("#route-test-client-trigger");
  const menu = $("#route-test-client-menu");
  const setOpen = (open) => {
    menu?.classList.toggle("hidden", !open);
    picker.classList.toggle("is-open", open);
    trigger?.setAttribute("aria-expanded", open ? "true" : "false");
  };
  trigger?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setOpen(menu.classList.contains("hidden"));
  });
  $$(".rt-select-option", menu).forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const val = btn.dataset.value || "";
      if (sel) {
        sel.value = val;
        sel.dataset.selectedValue = val;
      }
      setOpen(false);
      fillRouteTestClients(rows);
    });
  });
  if (!window.__rtSelectOutsideBound) {
    window.__rtSelectOutsideBound = true;
    document.addEventListener("click", (e) => {
      const p = $("#route-test-client-picker");
      if (!p || p.contains(e.target)) return;
      p.classList.remove("is-open");
      $("#route-test-client-menu")?.classList.add("hidden");
      $("#route-test-client-trigger")?.setAttribute("aria-expanded", "false");
    });
  }
}

function renderRouteTestResult(data) {
  const box = $("#route-test-result");
  if (!box) return;
  if (!data) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  const cls = routeBadgeClass(data.route);
  const label = escHtml(data.route_label || data.route || "—");
  const client = data.vpn_ip ? `<code>${escHtml(data.vpn_ip)}</code>` : "глобально";
  const outbound = data.outbound ? `<code>${escHtml(data.outbound)}</code>` : "—";
  const reason = escHtml(data.reason || "");
  box.classList.remove("hidden");
  box.innerHTML = `<div class="route-test-rows">
      <div class="route-test-row">
        <span class="route-test-label">Маршрут</span>
        <span class="route-test-value"><span class="route-badge ${cls}">${label}</span></span>
      </div>
      <div class="route-test-row">
        <span class="route-test-label">Домен</span>
        <span class="route-test-value"><strong>${escHtml(data.domain)}</strong></span>
      </div>
      <div class="route-test-row">
        <span class="route-test-label">Клиент</span>
        <span class="route-test-value">${client}</span>
      </div>
      <div class="route-test-row">
        <span class="route-test-label">Outbound</span>
        <span class="route-test-value">${outbound}</span>
      </div>
      <div class="route-test-row">
        <span class="route-test-label">Правило</span>
        <span class="route-test-value">${reason}</span>
      </div>
    </div>`;
}

function formatUptime(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return "—";
  const s = Math.max(0, Math.floor(Number(sec)));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}д ${hours}ч`;
  if (hours > 0) return `${hours}ч ${mins}м`;
  if (mins > 0) return `${mins}м`;
  return `${s}с`;
}

function containerDisplayName(name) {
  if (name === "vpn-core") return "vpn-core";
  if (name === "sing-box-router") return "sing-box";
  if (name === "amnezia-awg2") return "Amnezia";
  if (name === "adguardhome") return "AdGuard";
  if (name === "tunnel-ops" || name === "tunnel_ops") return "Admin";
  return name;
}

function renderSystemHealth(health) {
  const grid = $("#system-health-grid");
  const summary = $("#health-summary");
  if (!grid) return;
  if (!health) {
    grid.innerHTML = '<p class="hint">Нет данных о сервере</p>';
    if (summary) summary.textContent = "";
    return;
  }

  const containers = health.containers || [];
  const disk = health.disk;
  const logs = health.logs || [];
  const exits = health.exits || [];
  const ndpi = health.ndpi || null;

  if (summary) {
    const ndpiBit = ndpi
      ? ` · nDPI ${ndpi.loaded ? "ok" : (ndpi.status || "down")}`
      : "";
    summary.textContent =
      `контейнеры ${health.containers_running || 0}/${health.containers_total || 0} · ` +
      `exit ${health.exits_healthy || 0}/${health.exits_total || 0}` +
      ndpiBit +
      (disk ? ` · диск ${disk.used_percent}%` : "");
  }

  const containerCards = containers.map((c) => {
    const ok = !!c.running;
    const tone = ok ? "ok" : "bad";
    const status = ok ? "running" : (c.status || "down");
    const version = (c.version || "").trim();
    const latest = (c.latest_version || "").trim();
    const update = c.update_available;
    const metaParts = [];
    if (version) metaParts.push(version);
    if (ok) metaParts.push(`uptime ${formatUptime(c.uptime_sec)}`);
    else if (c.status === "missing") metaParts.push("контейнер не запущен");
    else metaParts.push(String(c.status || "down"));
    let verPill = "";
    if (update === true && latest) {
      verPill = `<span class="health-pill warn health-pill-sm" title="Доступна ${escHtml(latest)}">обновить → ${escHtml(latest)}</span>`;
    } else if (update === false && version) {
      verPill = `<span class="health-pill ok health-pill-sm">актуально</span>`;
    } else if (latest && version) {
      verPill = `<span class="health-pill health-pill-sm" title="latest ${escHtml(latest)}">latest ${escHtml(latest)}</span>`;
    }
    return `<div class="health-item health-${tone}">
      <div class="health-item-top">
        <span class="health-item-title">${escHtml(containerDisplayName(c.name))}</span>
        <span class="health-pill ${tone} health-pill-sm">${escHtml(status)}</span>
      </div>
      <div class="health-item-meta">${escHtml(metaParts.join(" · "))}</div>
      ${verPill ? `<div class="health-item-ver">${verPill}</div>` : ""}
      <code class="health-item-code">${escHtml(c.name)}</code>
    </div>`;
  }).join("");

  const exitCards = exits.map((ex) => {
    const ok = !!ex.healthy;
    const hs = formatHandshakeAge(ex.handshake_age_sec);
    return `<div class="health-item health-${ok ? "ok" : "bad"}">
      <div class="health-item-top">
        <span class="health-item-title">${escHtml(ex.label || ex.id || "exit")}</span>
        <span class="health-pill ${ok ? "ok" : "bad"} health-pill-sm">${ok ? "OK" : "down"}</span>
      </div>
      <div class="health-item-meta">handshake ${escHtml(hs.text)}</div>
      <code class="health-item-code">${escHtml(ex.interface || "—")}</code>
    </div>`;
  }).join("");

  let diskCard = "";
  if (disk) {
    const warn = Number(disk.used_percent) >= 85;
    diskCard = `<div class="health-item health-${warn ? "warn" : "ok"} health-item-wide">
      <div class="health-item-top">
        <span class="health-item-title">Диск</span>
        <span class="health-pill ${warn ? "warn" : "ok"} health-pill-sm">${escHtml(String(disk.used_percent))}%</span>
      </div>
      <div class="health-meter" aria-hidden="true"><span style="width:${Math.min(100, Number(disk.used_percent) || 0)}%"></span></div>
      <div class="health-item-meta">${escHtml(formatBytes(disk.used_bytes))} / ${escHtml(formatBytes(disk.total_bytes))} · свободно ${escHtml(formatBytes(disk.free_bytes))}</div>
    </div>`;
  }

  let logsCard = "";
  if (logs.length) {
    const top = logs.slice(0, 8).map((row) => {
      const mtime = row.mtime ? new Date(row.mtime).toLocaleString("ru-RU") : "";
      return `<li>
        <span class="health-log-name" title="${escHtml(row.path || row.name)}">${escHtml(row.name)}</span>
        <span class="health-log-meta">${mtime ? escHtml(mtime) + " · " : ""}<strong>${escHtml(formatBytes(row.size_bytes))}</strong></span>
      </li>`;
    }).join("");
    logsCard = `<div class="health-item health-neutral health-item-wide">
      <div class="health-item-top">
        <span class="health-item-title">Логи и данные</span>
        <span class="health-pill health-pill-sm">${logs.length}</span>
      </div>
      <ul class="health-log-list">${top}</ul>
    </div>`;
  }

  let ndpiCard = "";
  if (ndpi) {
    const ok = !!ndpi.running || (!!ndpi.loaded && ndpi.kernel_ok !== false);
    const tone = ok ? "ok" : (ndpi.status === "mismatch" ? "warn" : "bad");
    const status = ndpi.status || (ndpi.loaded ? "loaded" : "missing");
    const version = (ndpi.version || "").trim();
    const latest = (ndpi.latest_version || "").trim();
    const update = ndpi.update_available;
    const metaParts = [];
    if (version) metaParts.push(version);
    if (ndpi.kernel) metaParts.push(`kernel ${ndpi.kernel}${ndpi.kernel_ok === false ? " ≠ module" : ""}`);
    if (ndpi.protocols) metaParts.push(`${ndpi.protocols} proto`);
    let verPill = "";
    if (update === true && latest) {
      verPill = `<span class="health-pill warn health-pill-sm" title="Пересоберите: install-ndpi.sh">обновить → ${escHtml(latest)}</span>`;
    } else if (update === false && version) {
      verPill = `<span class="health-pill ok health-pill-sm">актуально</span>`;
    } else if (latest && version) {
      verPill = `<span class="health-pill health-pill-sm" title="upstream ${escHtml(latest)}">upstream ${escHtml(latest)}</span>`;
    }
    ndpiCard = `<div class="health-item health-${tone}">
      <div class="health-item-top">
        <span class="health-item-title">nDPI</span>
        <span class="health-pill ${tone} health-pill-sm">${escHtml(status)}</span>
      </div>
      <div class="health-item-meta">${escHtml(metaParts.join(" · ") || "модуль xt_ndpi")}</div>
      ${verPill ? `<div class="health-item-ver">${verPill}</div>` : ""}
      <code class="health-item-code">${escHtml(ndpi.module_path || ndpi.name || "xt_ndpi")}</code>
    </div>`;
  }

  grid.innerHTML =
    `<div class="health-section"><div class="health-section-title">Контейнеры</div><div class="health-section-grid">${containerCards || '<p class="hint">Нет данных</p>'}</div></div>` +
    `<div class="health-section"><div class="health-section-title">Host</div><div class="health-section-grid">${ndpiCard || '<p class="hint">nDPI: нет данных</p>'}</div></div>` +
    `<div class="health-section"><div class="health-section-title">Exit-туннели</div><div class="health-section-grid">${exitCards || '<p class="hint">Нет exit</p>'}</div></div>` +
    `<div class="health-section"><div class="health-section-title">Ресурсы</div><div class="health-section-grid">${diskCard}${logsCard}</div></div>`;
}

async function loadSystemHealth() {
  const data = await api("/api/dashboard");
  if (!data) return;
  dashboardData = data;
  renderSystemHealth(data.health);
}

async function loadDashboard() {
  const data = await api("/api/dashboard");
  if (!data) return;
  dashboardData = data;
  renderTrafficFlow(data);
  renderDashboardExits(data.exits || []);
  updateRouteLegend();
  fillRouteTestClients(data.clients || []);
  const updated = data.updated_at
    ? new Date(data.updated_at).toLocaleString("ru-RU")
    : "—";
  const hint = $("#dashboard-updated");
  if (hint) {
    hint.textContent = `Обновлено: ${updated} · ноды ${data.exits_healthy || 0}/${data.exits_total || 0} OK · клиентов ${data.clients_count || 0}`;
  }
}

async function runRouteTest(event) {
  event.preventDefault();
  const domain = $("#route-test-domain")?.value.trim();
  const vpnIp = $("#route-test-client")?.value.trim();
  if (!domain) {
    showError("Укажите домен для теста маршрута");
    return;
  }
  const button = event.submitter || $("#route-test-form button[type='submit']");
  await withButtonSaving(button, async () => {
    clearError();
    const params = new URLSearchParams({ domain });
    if (vpnIp) params.set("vpn_ip", vpnIp);
    try {
      const data = await api(`/api/route-test?${params}`);
      renderRouteTestResult(data);
    } catch (err) {
      renderRouteTestResult(null);
      showError(`Тест маршрута: ${err.message || err}`);
    }
  });
}
