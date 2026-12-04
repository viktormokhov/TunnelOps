const TAB_TITLES = {
  overview: t("nav.overview"),
  routing: t("nav.logs"),
  traffic: t("nav.traffic"),
  clients: t("nav.clients"),
  exits: t("nav.exits"),
  "ip-cidr": t("nav.ip"),
  "domains": t("nav.domains"),
  geo: t("nav.geo"),
  health: t("nav.server"),
  settings: t("nav.settings"),
};

function setTopbarPage(tabId) {
  const el = $("#topbar-page");
  if (el) el.textContent = TAB_TITLES[tabId] || "TunnelOps";
}

function setMobileNavOpen(open) {
  document.body.classList.toggle("nav-open", open);
  const btn = $("#nav-toggle");
  const backdrop = $("#sidebar-backdrop");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (backdrop) backdrop.setAttribute("aria-hidden", open ? "false" : "true");
}

function closeMobileNav() {
  setMobileNavOpen(false);
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function animatePanelEnter(panel) {
  if (!panel || prefersReducedMotion()) return;
  panel.classList.remove("panel-enter");
  void panel.offsetWidth;
  panel.classList.add("panel-enter");
  const motion = window.__tunnelMotion;
  if (motion?.animate) {
    motion.animate(panel, { opacity: [0, 1], y: [8, 0] }, { duration: 0.28, easing: "ease-out" });
  }
}

function bindGlassCardMotion() {
  if (prefersReducedMotion() || !window.__tunnelMotion?.animate) return;
  // Skip Server (#system-health-card / .health-card) — hover lift feels like a jumping tile.
  const cards = $$(".dashboard-card, .traffic-flow-card").filter(
    (card) => !card.classList.contains("health-card") && card.id !== "system-health-card"
  );
  cards.forEach((card) => {
    if (card.dataset.glassBound === "1") return;
    card.dataset.glassBound = "1";
    card.classList.add("glass-lift");
    card.addEventListener("mouseenter", () => {
      window.__tunnelMotion.animate(card, { y: -4 }, { duration: 0.18, easing: "ease-out" });
    });
    card.addEventListener("mouseleave", () => {
      window.__tunnelMotion.animate(card, { y: 0 }, { duration: 0.2, easing: "ease-out" });
    });
  });
}

const EXIT_GATED_TABS = new Set(["domains", "ip-cidr", "geo"]);
const CLIENT_GATED_TABS = new Set(["clients"]);

function hasExitNodes() {
  const exits = (typeof routingSettings !== "undefined" && routingSettings && routingSettings.exits) || [];
  return exits.length > 0;
}

function hasEnabledClientProtocol() {
  const protos =
    (typeof protocolsState !== "undefined" && protocolsState) ||
    (typeof clientsSettings !== "undefined" && clientsSettings && clientsSettings.protocols) ||
    {};
  return Object.keys(protos).some((id) => !!(protos[id] && protos[id].enabled));
}

function syncExitGatedNav() {
  const ok = hasExitNodes();
  $$(".nav-item").forEach((btn) => {
    if (!EXIT_GATED_TABS.has(btn.dataset.tab)) return;
    btn.disabled = !ok;
    btn.classList.toggle("is-disabled", !ok);
    btn.title = ok ? "" : t("clients.need_exit");
    btn.setAttribute("aria-disabled", ok ? "false" : "true");
  });
  syncClientGatedNav();
}

function syncClientGatedNav() {
  const ok = hasEnabledClientProtocol();
  $$(".nav-item").forEach((btn) => {
    if (!CLIENT_GATED_TABS.has(btn.dataset.tab)) return;
    btn.disabled = !ok;
    btn.classList.toggle("is-disabled", !ok);
    btn.title = ok ? "" : t("clients.enable_proto_settings");
    btn.setAttribute("aria-disabled", ok ? "false" : "true");
  });
}

function switchTab(tabId) {
  if (!VALID_TABS.has(tabId)) tabId = "overview";
  if (EXIT_GATED_TABS.has(tabId) && !hasExitNodes()) {
    if (typeof toast === "function") toast(t("clients.need_exit"), "err");
    tabId = "exits";
  }
  if (CLIENT_GATED_TABS.has(tabId) && !hasEnabledClientProtocol()) {
    if (typeof toast === "function") toast(t("clients.enable_proto_settings"), "err");
    tabId = "settings";
  }
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  $$(".panel").forEach((p) => {
    p.classList.remove("active", "panel-enter");
  });
  const panel = $(`#panel-${tabId}`);
  if (panel) {
    panel.classList.add("active");
    animatePanelEnter(panel);
  }
  localStorage.setItem("tunnel-ops-tab", tabId);
  setTopbarPage(tabId);
  closeMobileNav();
  // First visit: full hydrate. Later visits: light refresh for live panels only.
  if (!tabLoaded.has(tabId)) {
    ensureTabData(tabId);
  } else if (tabId === "overview") {
    loadDashboard();
  } else if (tabId === "routing") {
    loadRouting({ refreshFacets: true, live: true });
  } else if (tabId === "health") {
    loadSystemHealth();
  }
  requestAnimationFrame(bindGlassCardMotion);
}

$$(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

const navToggleBtn = $("#nav-toggle");
if (navToggleBtn) {
  navToggleBtn.addEventListener("click", () => {
    setMobileNavOpen(!document.body.classList.contains("nav-open"));
  });
}
const sidebarBackdrop = $("#sidebar-backdrop");
if (sidebarBackdrop) {
  sidebarBackdrop.addEventListener("click", () => closeMobileNav());
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("nav-open")) {
    closeMobileNav();
  }
});
window.addEventListener("resize", () => {
  if (window.matchMedia("(min-width: 769px)").matches) closeMobileNav();
});

$("#routing-date").value = todayIso();
$("#routing-date").addEventListener("change", () => {
  Object.values(routingColFilters).forEach((set) => set.clear());
  routingFacetsDate = "";
  loadRouting({ resetOffset: true, refreshFacets: true, live: true });
});
renderRoutingHead();
renderClientsHead();

$("#routing-search").addEventListener("input", () => {
  if (routingSearchTimer) clearTimeout(routingSearchTimer);
  routingSearchTimer = setTimeout(
    () => loadRouting({ resetOffset: true, live: false }),
    350,
  );
});
$("#routing-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    if (routingSearchTimer) clearTimeout(routingSearchTimer);
    loadRouting({ resetOffset: true, live: false });
  }
});
$("#routing-prev").addEventListener("click", () => {
  routingOffset = Math.max(0, routingOffset - 100);
  loadRouting({ live: false });
});
$("#routing-next").addEventListener("click", () => {
  routingOffset += 100;
  loadRouting({ live: false });
});
$("#refresh-routing").addEventListener("click", () => {
  const btn = $("#refresh-routing");
  withButtonSaving(btn, async () => {
    routingFacetsDate = "";
    await loadRouting({ refreshFacets: true, live: true });
    await loadStats();
  });
});
$("#refresh-traffic").addEventListener("click", () => {
  withButtonSaving($("#refresh-traffic"), () => loadTraffic());
});

const refreshDashboardBtn = $("#refresh-dashboard");
if (refreshDashboardBtn) {
  refreshDashboardBtn.addEventListener("click", () =>
    withButtonSaving(refreshDashboardBtn, () => loadDashboard()),
  );
}
const refreshHealthBtn = $("#refresh-health");
if (refreshHealthBtn) {
  refreshHealthBtn.addEventListener("click", () =>
    withButtonSaving(refreshHealthBtn, () => loadSystemHealth()),
  );
}
const routeTestForm = $("#route-test-form");
if (routeTestForm) {
  routeTestForm.addEventListener("submit", runRouteTest);
}

$$(".period-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    $$(".period-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    trafficPeriod = btn.dataset.period;
    renderTrafficTables();
  });
});


function collectTunnelForm() {
  const endpoint = $("#exit-tunnel-endpoint").value.trim();
  const peer = $("#exit-tunnel-peer-key").value.trim();
  const priv = $("#exit-tunnel-private-key").value.trim();
  const address = $("#exit-tunnel-address").value.trim();
  if (!endpoint && !peer && !priv) return null;
  const tunnel = { endpoint, peer_public_key: peer };
  if (priv) tunnel.private_key = priv;
  if (address) tunnel.address = address;
  return tunnel;
}

function clearTunnelForm() {
  $("#exit-tunnel-endpoint").value = "";
  $("#exit-tunnel-peer-key").value = "";
  $("#exit-tunnel-private-key").value = "";
  $("#exit-tunnel-address").value = "";
  $("#exit-tunnel-pub-hint").textContent = "";
}

$("#exit-add-btn")?.addEventListener("click", () => {
  const id = $("#exit-add-id").value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const label = $("#exit-add-label").value.trim();
  const outbound = (($("#exit-add-outbound")?.value || "").trim().toLowerCase() || `exit-${id}`);
  const iface = (($("#exit-add-interface")?.value || "").trim().toLowerCase() || `awg-exit-${id}`);
  if (!id || !/^exit-[a-z0-9_-]+$/.test(outbound)) {
    showError(t("exit.need_outbound"));
    return;
  }
  clearError();
  const existing = (routingSettings.custom_exits || []).findIndex((row) => row.id === id);
  const row = { id, label: label || id, outbound, interface: iface, protocol: ($("#exit-add-protocol")?.value || "awg") };
  const tunnel = collectTunnelForm();
  if (tunnel) row.tunnel = tunnel;
  if (existing >= 0) routingSettings.custom_exits[existing] = row;
  else {
    routingSettings.custom_exits = routingSettings.custom_exits || [];
    routingSettings.custom_exits.push(row);
  }
  routingSettings.custom_exits.sort((a, b) => a.id.localeCompare(b.id));
  rebuildRoutingExitsFromState();
  renderExitServersTable();
  renderDefaultExitOptions();
  renderDomainRouteSelect();
  $("#exit-add-id").value = "";
  $("#exit-add-label").value = "";
  $("#exit-add-outbound") && ($("#exit-add-outbound").value = "");
  $("#exit-add-interface") && ($("#exit-add-interface").value = "");
  clearTunnelForm();
});

$("#exit-tunnel-gen-key").addEventListener("click", async () => {
  const hint = $("#exit-tunnel-pub-hint");
  hint.textContent = t("common.generating");
  try {
    const data = await api("/api/routing/tunnels/generate-key", { method: "POST", body: "{}" });
    if (!data) return;
    $("#exit-tunnel-private-key").value = data.private_key || "";
    hint.textContent = data.public_key ? `Public key (enter_node): ${data.public_key}` : "";
  } catch (err) {
    hint.textContent = String(err.message || err);
  }
});

$("#exit-add-id")?.addEventListener("input", () => {
  const id = $("#exit-add-id").value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!id) return;
  if ($("#exit-add-outbound") && !$("#exit-add-outbound").value.trim()) $("#exit-add-outbound").value = `exit-${id}`;
  if ($("#exit-add-interface") && !$("#exit-add-interface").value.trim()) $("#exit-add-interface").value = `awg-exit-${id}`;
});


function downloadDomainRoutesJson() {
  const rows = routingSettings.domain_routes || [];
  const payload = {
    type: "domain-routes",
    version: 1,
    routes: rows.map((r) => ({ domain: r.domain, route: r.route })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "domain-routes.json";
  a.click();
  URL.revokeObjectURL(url);
  const st = $("#domains-status");
  if (st) st.textContent = `${t("common.exported")}${rows.length}`;
}

function normalizeDomainRouteRows(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && Array.isArray(raw.routes)) list = raw.routes;
  else if (raw && Array.isArray(raw.domain_routes)) list = raw.domain_routes;
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const domain = String(item.domain || "").trim().toLowerCase().replace(/^\./, "");
    const route = String(item.route || "").trim().toLowerCase();
    if (!domain || !route || seen.has(domain)) continue;
    seen.add(domain);
    out.push({ domain, route });
  }
  out.sort((a, b) => a.domain.localeCompare(b.domain));
  return out;
}

async function importDomainRoutesFile(file) {
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const st = $("#domains-status");
    if (st) st.textContent = t("err.bad_json");
    return;
  }
  const incoming = normalizeDomainRouteRows(data);
  if (!incoming.length) {
    const st = $("#domains-status");
    if (st) st.textContent = t("ip.file_empty");
    return;
  }
  const replace = confirm(
    t("domains.import_confirm", {
      n: incoming.length,
      cur: (routingSettings.domain_routes || []).length,
    }),
  );
  if (replace) {
    routingSettings.domain_routes = incoming;
  } else {
    const map = new Map((routingSettings.domain_routes || []).map((r) => [r.domain, r.route]));
    for (const row of incoming) map.set(row.domain, row.route);
    routingSettings.domain_routes = [...map.entries()]
      .map(([domain, route]) => ({ domain, route }))
      .sort((a, b) => a.domain.localeCompare(b.domain));
  }
  renderDomainRoutesTable();
  const st = $("#domains-status");
  if (st) st.textContent = replace ? t("geo.replaced_unsaved") : t("ip.imported_unsaved");
}

$("#domain-export")?.addEventListener("click", () => downloadDomainRoutesJson());
$("#domain-import")?.addEventListener("click", () => $("#domain-import-file")?.click());
$("#domain-import-file")?.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) await importDomainRoutesFile(file);
});
$("#domain-route-add").addEventListener("click", () => {
  const domain = $("#domain-route-input").value.trim().toLowerCase().replace(/^\./, "");
  const route = getDomainSelectedRoute();
  if (!domain) return;
  const existing = routingSettings.domain_routes.findIndex((r) => r.domain === domain);
  if (existing >= 0) routingSettings.domain_routes[existing].route = route;
  else routingSettings.domain_routes.push({ domain, route });
  routingSettings.domain_routes.sort((a, b) => a.domain.localeCompare(b.domain));
  $("#domain-route-input").value = "";
  renderDomainRoutesTable();
});
$("#domain-add-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  $("#domain-route-add")?.click();
});
$("#domain-route-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("#domain-route-add").click();
  }
});

$("#ip-cidr-route-add").addEventListener("click", () => {
  const name = $("#ip-cidr-route-name").value.trim();
  const route = getIpCidrSelectedRoute();
  const cidrs = parseIpCidrInput($("#ip-cidr-route-cidrs").value);
  if (!name || !cidrs.length) return;
  const row = { name, route, cidrs };
  if (ipCidrRouteEditIdx != null) {
    routingSettings.ip_cidr_routes[ipCidrRouteEditIdx] = row;
  } else {
    const existing = routingSettings.ip_cidr_routes.findIndex(
      (item) => item.name.toLowerCase() === name.toLowerCase()
    );
    if (existing >= 0) routingSettings.ip_cidr_routes[existing] = row;
    else routingSettings.ip_cidr_routes.push(row);
  }
  routingSettings.ip_cidr_routes.sort((a, b) => a.name.localeCompare(b.name, uiSortLocale()));
  resetIpCidrRouteForm();
  renderIpCidrRoutesTable();
});

$("#ip-cidr-route-cancel").addEventListener("click", () => resetIpCidrRouteForm());

$("#save-routing").addEventListener("click", () => saveRoutingSettings());
const SPEEDTEST_PING_HOST = "1.1.1.1";
const SPEEDTEST_SPEED_HOST = "speed.cloudflare.com";

function _speedtestSetGauge(kind, ratio, { animate = true } = {}) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const arc = $(`#speedtest-arc-${kind}`);
  const needle = $(`#speedtest-needle-${kind}`);
  const apply = () => {
    if (arc) arc.style.strokeDasharray = `${(r * 100).toFixed(1)} 100`;
    if (needle) needle.style.transform = `rotate(${(-90 + r * 180).toFixed(1)}deg)`;
  };
  if (!animate) {
    [arc, needle].forEach((el) => el?.classList.add("is-instant"));
    apply();
    requestAnimationFrame(() => {
      [arc, needle].forEach((el) => el?.classList.remove("is-instant"));
    });
    return;
  }
  apply();
}

function _speedtestFreezeGauges() {
  ["down", "up", "ping"].forEach((kind) => {
    const arc = $(`#speedtest-arc-${kind}`);
    const needle = $(`#speedtest-needle-${kind}`);
    if (needle) {
      const tr = getComputedStyle(needle).transform;
      needle.style.animation = "none";
      needle.style.transform = tr === "none" ? "rotate(-90deg)" : tr;
    }
    if (arc) {
      const dash = getComputedStyle(arc).strokeDasharray;
      arc.style.animation = "none";
      if (dash) arc.style.strokeDasharray = dash;
    }
  });
}

function _speedtestClearAnimOverride() {
  ["down", "up", "ping"].forEach((kind) => {
    const arc = $(`#speedtest-arc-${kind}`);
    const needle = $(`#speedtest-needle-${kind}`);
    needle?.style.removeProperty("animation");
    arc?.style.removeProperty("animation");
  });
}

function _speedtestReset({ animate = false } = {}) {
  _speedtestClearAnimOverride();
  ["down", "up", "ping"].forEach((k) => _speedtestSetGauge(k, 0, { animate }));
  const na = t("exits.speed_na");
  if ($("#speedtest-down-value")) $("#speedtest-down-value").textContent = na;
  if ($("#speedtest-up-value")) $("#speedtest-up-value").textContent = na;
  if ($("#speedtest-ping-value")) $("#speedtest-ping-value").textContent = na;
  if ($("#speedtest-meta")) $("#speedtest-meta").innerHTML = "";
  if ($("#speedtest-status")) $("#speedtest-status").textContent = "";
}

function _speedtestUpdateTarget(probe = null) {
  const el = $("#speedtest-target");
  const how = $("#speedtest-how");
  const sel = $("#speedtest-exit");
  if (!el || !sel) return;
  const id = (sel.value || "").trim();
  const ping = (probe && probe.ping_target) || SPEEDTEST_PING_HOST;
  const speed = (probe && probe.speed_host) || SPEEDTEST_SPEED_HOST;
  if (id === "direct") {
    el.textContent = t("exits.speed_target_direct", { ping, speed });
  } else {
    const ex = (routingSettings.exits || []).find((row) => row.id === id);
    el.textContent = t("exits.speed_target_exit", {
      label: (ex && (ex.label || ex.id)) || id,
      ping,
      speed,
    });
  }
  if (how) {
    const sizeMb = _speedtestSizeMb();
    how.textContent = t("exits.speed_how", { n: sizeMb });
  }
}

function _speedtestSizeMb() {
  const raw = Number($("#speedtest-size")?.value || 5);
  return [5, 10, 25, 50, 100].includes(raw) ? raw : 5;
}

function _speedtestMethodLabel(method) {
  const key = `exits.speed_method_${String(method || "").toLowerCase()}`;
  const label = t(key);
  return label === key ? String(method || "") : label;
}

function openSpeedtestModal() {
  const modal = $("#speedtest-modal");
  const sel = $("#speedtest-exit");
  if (!modal || !sel) return;
  const exits = routingSettings.exits || [];
  const def = routingSettings.default_exit || (exits[0] && exits[0].id) || "";
  const directLabel = t("exits.speed_direct");
  const opts = [
    `<option value="direct">${escHtml(directLabel)}</option>`,
    ...exits.map((ex) => {
      const id = escHtml(ex.id);
      const label = escHtml(ex.label || ex.id);
      const selected = ex.id === def ? " selected" : "";
      return `<option value="${id}"${selected}>${label} (${id})</option>`;
    }),
  ];
  sel.innerHTML = opts.join("");
  _speedtestReset({ animate: false });
  _speedtestUpdateTarget();
  modal.classList.remove("hidden");
}

function closeSpeedtestModal() {
  $("#speedtest-modal")?.classList.add("hidden");
  _speedtestCard()?.classList.remove("is-running");
}

function _speedtestMetaChip(label, value) {
  return `<div class="speedtest-chip"><span class="speedtest-chip-label">${escHtml(label)}</span><span class="speedtest-chip-value">${value}</span></div>`;
}

function _speedtestCard() {
  return $("#speedtest-modal .speedtest-card");
}

async function runSpeedtest() {
  const exitId = ($("#speedtest-exit")?.value || "").trim();
  const status = $("#speedtest-status");
  const btn = $("#speedtest-run");
  const card = _speedtestCard();
  if (!exitId) {
    if (status) status.textContent = t("common.error");
    return;
  }
  await withButtonSaving(btn, async () => {
    _speedtestReset({ animate: false });
    card?.classList.add("is-running");
    if (status) status.textContent = t("exits.speedtest_running");
    let data = null;
    try {
      data = await api(`/api/exits/${encodeURIComponent(exitId)}/path-check`, {
        method: "POST",
        body: JSON.stringify({ size_mb: _speedtestSizeMb() }),
      });
    } catch (_) {
      data = null;
    }
    if (!data) {
      card?.classList.remove("is-running");
      if (status) status.textContent = t("common.error");
      return;
    }
    if (!data.ok) {
      card?.classList.remove("is-running");
      if (status) status.textContent = t("exits.speedtest_fail", { error: data.error || "fail" });
      return;
    }
    if (status) status.textContent = "";
    const down = data.download_mbps;
    const up = data.upload_mbps;
    const ping = data.latency_ms;
    const jitter = data.jitter_ms;
    const downRatio = down == null ? 0 : Math.min(1, Number(down) / 200);
    const upRatio = up == null ? 0 : Math.min(1, Number(up) / 100);
    const pingRatio = ping == null ? 0 : Math.min(1, Number(ping) / 300);
    // Freeze mid-sweep, then ease to result (no snap through zero).
    _speedtestFreezeGauges();
    card?.classList.remove("is-running");
    requestAnimationFrame(() => {
      _speedtestClearAnimOverride();
      requestAnimationFrame(() => {
        _speedtestSetGauge("down", downRatio);
        _speedtestSetGauge("up", upRatio);
        _speedtestSetGauge("ping", pingRatio);
      });
    });
    const na = t("exits.speed_na");
    $("#speedtest-down-value").textContent =
      down == null ? na : t("exits.speed_mbps", { n: Number(down).toFixed(1) });
    $("#speedtest-up-value").textContent =
      up == null ? na : t("exits.speed_mbps", { n: Number(up).toFixed(1) });
    $("#speedtest-ping-value").textContent =
      ping == null ? na : t("exits.speed_ms", { n: Math.round(Number(ping)) });
    const chips = [];
    if (jitter != null) {
      chips.push(_speedtestMetaChip(t("exits.speed_jitter"), escHtml(t("exits.speed_ms", { n: Math.round(Number(jitter)) }))));
    }
    if (data.min_ms != null && data.max_ms != null) {
      chips.push(_speedtestMetaChip(
        t("exits.speed_range"),
        `${Math.round(data.min_ms)}–${Math.round(data.max_ms)} ms`,
      ));
    }
    if (data.method) {
      chips.push(_speedtestMetaChip(t("exits.speed_latency_via"), escHtml(_speedtestMethodLabel(data.method))));
    }
    if (data.size_mb != null) {
      chips.push(_speedtestMetaChip(t("exits.speed_size"), `${Number(data.size_mb)} MB`));
    }
    $("#speedtest-meta").innerHTML = chips.join("");
    _speedtestUpdateTarget({
      ping_target: data.ping_target || SPEEDTEST_PING_HOST,
      speed_host: data.speed_host || SPEEDTEST_SPEED_HOST,
    });
  });
}

$("#exits-speedtest-open")?.addEventListener("click", () => openSpeedtestModal());
$("#speedtest-run")?.addEventListener("click", () => runSpeedtest());
$("#speedtest-exit")?.addEventListener("change", () => _speedtestUpdateTarget());
$("#speedtest-size")?.addEventListener("change", () => _speedtestUpdateTarget());
$$("[data-close-speedtest-modal]").forEach((el) => {
  el.addEventListener("click", () => closeSpeedtestModal());
});
const saveDomainsBtn = $("#save-domains");
if (saveDomainsBtn) {
  saveDomainsBtn.addEventListener("click", () => saveRoutingSettings({
    button: saveDomainsBtn,
    status: $("#domains-status"),
  }));
}
$("#save-ip-cidr").addEventListener("click", () => saveRoutingSettings({
  button: $("#save-ip-cidr"),
  status: $("#ip-cidr-status"),
}));

$("#refresh-clients").addEventListener("click", () => {
  loadClientsSettings({ button: $("#refresh-clients") });
});
$("#save-clients").addEventListener("click", () => saveClientsSettings());
$("#create-client-open")?.addEventListener("click", () => openCreateClientModal());
$("#create-client-submit")?.addEventListener("click", () => createAmneziaClient());
$("#create-client-name")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    createAmneziaClient();
  }
});
$$("[data-close-create-client]").forEach((el) => {
  el.addEventListener("click", () => closeCreateClientModal());
});

$("#block-modal-search").addEventListener("input", (e) => {
  renderBlockModalGrid(e.target.value);
});
$("#block-modal-all")?.addEventListener("change", (e) => {
  toggleBlockModalAll(e.target.checked);
});
$("#block-modal-apply").addEventListener("click", () => applyBlockModal());
$("#rate-limit-modal-apply").addEventListener("click", () => applyRateLimitModal());
$("#site-block-modal-apply")?.addEventListener("click", () => applySiteBlockModal());
$("#site-block-add")?.addEventListener("click", () => addSiteBlockDomain());
$("#site-block-input")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addSiteBlockDomain();
  }
});
$$("[data-close-modal]").forEach((el) => {
  el.addEventListener("click", () => closeBlockModal());
});
$$("[data-close-rate-modal]").forEach((el) => {
  el.addEventListener("click", () => closeRateLimitModal());
});
$$("[data-close-site-block-modal]").forEach((el) => {
  el.addEventListener("click", () => closeSiteBlockModal());
});
$$("[data-close-sites-modal]").forEach((el) => {
  el.addEventListener("click", () => closeSitesModal());
});
$$("[data-close-config-modal]").forEach((el) => {
  el.addEventListener("click", closeClientConfigModal);
});
$("#client-config-copy")?.addEventListener("click", () => copyClientConfig());
$("#client-config-reissue")?.addEventListener("click", () => reissueClientConfig());
$("#client-config-reality-save")?.addEventListener("click", () => {
  if (typeof saveClientConfigReality === "function") saveClientConfigReality();
});
$("#client-config-qr-prev")?.addEventListener("click", () => {
  if (clientConfigQrChunkIndex > 0) {
    clientConfigQrChunkIndex -= 1;
    renderClientConfigQr(clientConfigModalData);
  }
});
$("#client-config-qr-next")?.addEventListener("click", () => {
  const total = getClientConfigQrCodes(clientConfigModalData).length;
  if (clientConfigQrChunkIndex < total - 1) {
    clientConfigQrChunkIndex += 1;
    renderClientConfigQr(clientConfigModalData);
  }
});
$("#client-config-format-vpn")?.addEventListener("click", () => setClientConfigFormat("vpn"));
$("#client-config-format-vpn-link")?.addEventListener("click", () => setClientConfigFormat("vpn-link"));
$("#client-config-format-native")?.addEventListener("click", () => setClientConfigFormat("native"));
$("#clients-help-open")?.addEventListener("click", () => {
  $("#clients-help-modal")?.classList.remove("hidden");
});
$$("[data-close-clients-help]").forEach((el) => {
  el.addEventListener("click", () => $("#clients-help-modal")?.classList.add("hidden"));
});
$("#geo-help-open")?.addEventListener("click", () => {
  $("#geo-help-modal")?.classList.remove("hidden");
});
$$("[data-close-geo-help]").forEach((el) => {
  el.addEventListener("click", () => $("#geo-help-modal")?.classList.add("hidden"));
});
if (typeof bindGeoPanel === "function") bindGeoPanel();
$$("[data-close-dest-modal]").forEach((el) => {
  el.addEventListener("click", () => closeDestModal());
});
$("#sites-modal-clear")?.addEventListener("click", (e) => {
  clearClientStats(sitesModalVpn, { scope: "sites", reloadSites: true, button: e.currentTarget });
});
$("#dest-modal-clear")?.addEventListener("click", (e) => {
  clearClientStats(destModalVpn, { scope: "dest", reloadDest: true, button: e.currentTarget });
});
$("#dest-modal-prev")?.addEventListener("click", () => {
  if (destModalPage <= 0) return;
  destModalPage -= 1;
  renderDestModalPage();
});
$("#dest-modal-next")?.addEventListener("click", () => {
  const pages = Math.max(1, Math.ceil(destModalAddresses.length / DEST_MODAL_PAGE_SIZE));
  if (destModalPage >= pages - 1) return;
  destModalPage += 1;
  renderDestModalPage();
});
$$("#sites-period-tabs .period-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    $$("#sites-period-tabs .period-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    sitesModalPeriod = btn.dataset.period || "day";
    loadSitesModalData();
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#sites-modal").classList.contains("hidden")) closeSitesModal();
  if (e.key === "Escape" && !$("#dest-modal").classList.contains("hidden")) closeDestModal();
  if (e.key === "Escape" && !$("#create-client-modal").classList.contains("hidden")) closeCreateClientModal();
  if (e.key === "Escape" && !$("#client-config-modal").classList.contains("hidden")) closeClientConfigModal();
  if (e.key === "Escape" && !$("#clients-help-modal")?.classList.contains("hidden")) {
    $("#clients-help-modal")?.classList.add("hidden");
  }
  if (e.key === "Escape" && !$("#geo-help-modal")?.classList.contains("hidden")) {
    $("#geo-help-modal")?.classList.add("hidden");
  }
  if (e.key === "Escape" && !$("#geo-import-modal")?.classList.contains("hidden")) {
    if (typeof closeGeoImportModal === "function") closeGeoImportModal();
  }
  if (e.key === "Escape" && !$("#block-modal").classList.contains("hidden")) closeBlockModal();
  if (e.key === "Escape" && !$("#site-block-modal")?.classList.contains("hidden")) closeSiteBlockModal();
  if (e.key === "Escape" && !$("#rate-limit-modal").classList.contains("hidden")) closeRateLimitModal();
  if (e.key === "Escape" && !$("#speedtest-modal")?.classList.contains("hidden")) closeSpeedtestModal();
  if (e.key === "Escape") closeColFilterPopover();
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".col-filter-popover") && !e.target.closest(".col-filter-btn")) {
    closeColFilterPopover();
  }
});


(function setupAccountMenu() {
  const root = $("#account-menu");
  const btn = $("#account-menu-btn");
  const panel = $("#account-menu-panel");
  const pwdModal = $("#password-modal");
  if (!root || !btn || !panel) return;

  function closeMenu() {
    panel.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  }
  function openMenu() {
    panel.classList.remove("hidden");
    btn.setAttribute("aria-expanded", "true");
  }
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (panel.classList.contains("hidden")) openMenu();
    else closeMenu();
  });
  document.addEventListener("click", (e) => {
    if (!root.contains(e.target)) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });

  const openPwd = $("#account-change-password");
  if (openPwd && pwdModal) {
    openPwd.addEventListener("click", () => {
      closeMenu();
      pwdModal.classList.remove("hidden");
      $("#pwd-current")?.focus();
    });
  }
  $$("[data-close-password-modal]").forEach((el) => {
    el.addEventListener("click", () => {
      pwdModal?.classList.add("hidden");
      const st = $("#password-status");
      if (st) st.textContent = "";
    });
  });

})();

const passwordForm = $("#password-form");
if (passwordForm) passwordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const current = $("#pwd-current").value;
  const newPwd = $("#pwd-new").value;
  const confirm = $("#pwd-confirm").value;
  const status = $("#password-status");
  const button = passwordForm.querySelector('button[type="submit"]');
  if (newPwd !== confirm) {
    status.textContent = t("account.password_mismatch");
    return;
  }
  await withButtonSaving(button, async () => {
    status.textContent = t("common.saving");
    try {
      const data = await api("/api/settings/password", {
        method: "POST",
        body: JSON.stringify({ current_password: current, new_password: newPwd }),
      });
      if (!data) return;
      if (data.ok) {
        status.textContent = data.message || t("account.password_changed");
        e.target.reset();
        setTimeout(() => $("#password-modal")?.classList.add("hidden"), 700);
      } else {
        status.textContent = data.error || t("common.error");
      }
    } catch (err) {
      status.textContent = String(err.message || err);
    }
  });
});

async function runSettingsOp(path, statusEl, button) {
  await withButtonSaving(button, async () => {
    if (statusEl) {
      statusEl.textContent = t("common.working");
      statusEl.classList.remove("is-ok", "is-err", "is-warn");
    }
    try {
      const data = await api(path, { method: "POST" });
      if (!data) return;
      const steps = data.steps || [];
      const formatted = formatApplySteps(steps);
      if (statusEl) {
        statusEl.textContent = formatted
          || (data.ok === false ? (data.stderr || data.stdout || t("common.error")).slice(0, 120) : t("common.done"));
        statusEl.classList.toggle("is-ok", data.ok !== false);
        statusEl.classList.toggle("is-err", data.ok === false);
      }
      loadStats();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = String(err.message || err);
        statusEl.classList.add("is-err");
        statusEl.classList.remove("is-ok", "is-warn");
      }
    }
  });
}

function fillAccessPolicyForm(policy) {
  const cidr = $("#access-lan-cidr");
  const peer = $("#access-peer-isolation");
  const failClosed = $("#routing-fail-closed");
  const hint = $("#access-policy-hint");
  if (!policy) return;
  if (cidr) cidr.value = policy.lan_cidr || "";
  if (peer) peer.checked = policy.peer_isolation !== false;
  if (failClosed && typeof routingSettings !== "undefined") {
    failClosed.checked = routingSettings.fail_closed !== false;
  }
  if (hint) {
    const lanOn = !!(clientsSettings?.features?.lan_access);
    const lanN = (policy.lan_allow || []).length;
    const admN = (policy.admin_ips || []).length;
    const parts = [];
    if (lanOn) parts.push(t("settings.lan_allow", { n: lanN }));
    parts.push(
      t("settings.admins", { n: admN }) + (admN ? "" : t("settings.admins_empty")),
    );
    hint.textContent = parts.join(" · ");
  }
}

const accessPolicyForm = $("#access-policy-form");
if (accessPolicyForm) {
  accessPolicyForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const status = $("#access-policy-status");
    const body = {
      peer_isolation: !!$("#access-peer-isolation")?.checked,
    };
    const cidrEl = $("#access-lan-cidr");
    if (cidrEl) body.lan_cidr = (cidrEl.value || "").trim();
    if (status) status.textContent = t("common.saving");
    const data = await api("/api/settings/access-policy", {
      method: "PUT",
      body: JSON.stringify(body),
    });
    if (!data) {
      if (status) status.textContent = t("common.error");
      return;
    }
    const wantFailClosed = !!$("#routing-fail-closed")?.checked;
    let failClosedOk = true;
    if (typeof routingSettings !== "undefined" && routingSettings.fail_closed !== wantFailClosed) {
      const prev = { ...(routingSettings || {}) };
      const routeBody = {
        default_exit: prev.default_exit,
        exit_colors: prev.exit_colors || {},
        domain_routes: prev.domain_routes || [],
        ip_cidr_routes: prev.ip_cidr_routes || [],
        custom_exits: prev.custom_exits || [],
        fail_closed: wantFailClosed,
      };
      const routed = await api("/api/routing/settings", {
        method: "PUT",
        body: JSON.stringify(routeBody),
      });
      failClosedOk = !!routed;
      if (routed && typeof loadRoutingSettings === "function") {
        await loadRoutingSettings({ light: true });
      }
    }
    if (data.policy) {
      if (typeof clientsSettings !== "undefined") {
        clientsSettings.access_policy = data.policy;
        clientsSettings.lan_access = { cidr: data.policy.lan_cidr, allow: data.policy.lan_allow };
      }
      fillAccessPolicyForm(data.policy);
    }
    if (status) {
      const ok = !!data.ok && failClosedOk;
      status.textContent = ok ? t("common.saved") : ((data.steps || []).join(" · ") || t("common.error"));
      status.classList.toggle("is-ok", ok);
      status.classList.toggle("is-err", !ok);
    }
    if (typeof renderClientsTable === "function") renderClientsTable();
  });
}

const settingsBackup = $("#settings-backup");
const settingsRestore = $("#settings-restore");
const settingsRestoreFile = $("#settings-restore-file");
const settingsBackupStatus = $("#settings-backup-status");

if (settingsRestoreFile) {
  const label = $("#settings-restore-file-label");
  const syncRestoreFile = () => {
    const file = settingsRestoreFile.files && settingsRestoreFile.files[0];
    if (label) label.textContent = file ? file.name : t("backup.choose");
    if (label) label.classList.toggle("has-file", !!file);
    if (settingsRestore) settingsRestore.disabled = !file;
  };
  settingsRestoreFile.addEventListener("change", syncRestoreFile);
  syncRestoreFile();
}

if (settingsBackup) {
  settingsBackup.addEventListener("click", () =>
    withButtonSaving(settingsBackup, async () => {
      if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.preparing");
      try {
        const r = await fetch("/api/settings/backup");
        if (r.status === 401) {
          location.href = "/login";
          return;
        }
        if (!r.ok) throw new Error(await r.text());
        const blob = await r.blob();
        const dispo = r.headers.get("Content-Disposition") || "";
        const match = dispo.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : "tunnelops-backup.json";
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.downloaded");
      } catch (err) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = String(err.message || err);
      }
    }),
  );
}

if (settingsRestore && settingsRestoreFile) {
  settingsRestore.addEventListener("click", () =>
    withButtonSaving(settingsRestore, async () => {
      const file = settingsRestoreFile.files && settingsRestoreFile.files[0];
      if (!file) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.choose_file");
        return;
      }
      if (
        !window.confirm(
          t("backup.confirm"),
        )
      ) {
        return;
      }
      if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.restoring");
      try {
        const text = await file.text();
        const payload = JSON.parse(text);
        const data = await api("/api/settings/restore", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!data) return;
        const steps = data.steps || [];
        if (settingsBackupStatus) {
          settingsBackupStatus.textContent = steps.length
            ? t("backup.restored", { steps: steps.slice(0, 4).join("; ") + (steps.length > 4 ? "…" : "") })
            : t("common.done");
        }
        settingsRestoreFile.value = "";
        loadStats();
        if ($("#panel-clients")?.classList.contains("active")) loadClientsSettings();
        if ($("#panel-exits")?.classList.contains("active") || $("#panel-ip-cidr")?.classList.contains("active") || $("#panel-domains")?.classList.contains("active")) {
          loadRoutingSettings();
        }
      } catch (err) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = String(err.message || err);
      }
    }),
  );
}

const autoRefresh = $("#auto-refresh");
if (autoRefresh) autoRefresh.addEventListener("change", (e) => {
  if (refreshTimer) clearInterval(refreshTimer);
  if (e.target.checked) {
    refreshTimer = setInterval(() => {
      if ($("#panel-routing")?.classList.contains("active")) loadRouting({ live: true });
    }, 5000);
  }
});

const dashboardAutoRefresh = $("#dashboard-auto-refresh");
if (dashboardAutoRefresh) dashboardAutoRefresh.addEventListener("change", (e) => {
  if (dashboardTimer) clearInterval(dashboardTimer);
  if (e.target.checked) {
    dashboardTimer = setInterval(() => {
      if ($("#panel-overview")?.classList.contains("active")) loadDashboard();
    }, 30000);
  }
});

async function safeLoad(label, fn) {
  try {
    await fn();
    return true;
  } catch (err) {
    showError(`${label}: ${err.message || err}`);
    return false;
  }
}

const tabLoaded = new Set();

async function ensureTabData(tabId) {
  if (tabLoaded.has(tabId)) return;
  let ok = true;
  if (tabId === "overview") ok = await safeLoad(t("nav.overview"), () => loadDashboard());
  else if (tabId === "routing") ok = await safeLoad(t("nav.logs"), () => loadRouting({ refreshFacets: true, live: true }));
  else if (tabId === "traffic") ok = await safeLoad(t("nav.traffic"), () => loadTraffic());
  else if (tabId === "clients") ok = await safeLoad(t("nav.clients"), () => loadClientsSettings());
  else if (tabId === "domains") {
    ok = await safeLoad(t("nav.domains"), () => loadRoutingSettings({ light: true }));
    if (ok) tabLoaded.add("domains");
  } else if (tabId === "exits" || tabId === "ip-cidr") {
    ok = await safeLoad(t("nav.routes"), () => loadRoutingSettings());
    if (ok) {
      tabLoaded.add("exits");
      tabLoaded.add("ip-cidr");
      tabLoaded.add("domains");
    }
  }
  else if (tabId === "geo") ok = await safeLoad(t("nav.geo_short"), () => (typeof loadGeoList === "function" ? loadGeoList() : Promise.resolve()));
  else if (tabId === "health") ok = await safeLoad(t("nav.server"), () => loadSystemHealth());
  else if (tabId === "settings") ok = true;
  if (ok) tabLoaded.add(tabId);
}

(async function init() {
  clearError();
  const savedTab = localStorage.getItem("tunnel-ops-tab");
  const startTab = savedTab && VALID_TABS.has(savedTab) ? savedTab : "overview";
  // Lazy: only hydrate the active tab on boot (was loading 5 panels eagerly).
  if (startTab !== "overview") {
    switchTab(startTab);
  } else {
    setTopbarPage("overview");
    await ensureTabData("overview");
  }
  if (autoRefresh?.checked) {
    refreshTimer = setInterval(() => {
      if ($("#panel-routing")?.classList.contains("active")) loadRouting({ live: true });
    }, 5000);
  }
  if (dashboardAutoRefresh?.checked) {
    dashboardTimer = setInterval(() => {
      if ($("#panel-overview")?.classList.contains("active")) loadDashboard();
    }, 30000);
  }
  bindGlassCardMotion();
  // Motion One may load after app.js; retry briefly.
  let motionTries = 0;
  const motionWait = setInterval(() => {
    motionTries += 1;
    if (window.__tunnelMotion?.animate || motionTries > 20) {
      clearInterval(motionWait);
      bindGlassCardMotion();
    }
  }, 150);
})();
const SIDEBAR_COLLAPSE_KEY="tunnel-ops-sidebar-collapsed";
function setSidebarCollapsed(collapsed){
if(!window.matchMedia("(min-width:769px)").matches){document.body.classList.remove("sidebar-collapsed");return;}
document.body.classList.toggle("sidebar-collapsed",collapsed);
localStorage.setItem(SIDEBAR_COLLAPSE_KEY,collapsed?"1":"0");
const btn=$("#sidebar-collapse-toggle");
if(btn){btn.setAttribute("aria-pressed",collapsed?"true":"false");btn.setAttribute("aria-label",collapsed?"\u0420\u0430\u0437\u0432\u0435\u0440\u043d\u0443\u0442\u044c \u043c\u0435\u043d\u044e":"\u0421\u0432\u0435\u0440\u043d\u0443\u0442\u044c \u043c\u0435\u043d\u044e");btn.title=btn.getAttribute("aria-label");}
$$(".nav-item").forEach(el=>{const label=(el.textContent||"").replace(/\s+/g," ").trim().replace(/\u2197/g,"").trim();if(collapsed&&label)el.title=label;else el.removeAttribute("title");});
}
function initSidebarCollapse(){
const btn=$("#sidebar-collapse-toggle"); if(!btn)return;
setSidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)==="1");
btn.addEventListener("click",()=>setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed")));
window.addEventListener("resize",()=>{if(!window.matchMedia("(min-width:769px)").matches)document.body.classList.remove("sidebar-collapsed");else setSidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)==="1");});
}
initSidebarCollapse();

let ifaceLiveTimer = null;

function formatBitrate(bps) {
  const n = Number(bps) || 0;
  if (n < 1000) return n.toFixed(0) + " B/s";
  if (n < 1e6) return (n / 1000).toFixed(1) + " KB/s";
  if (n < 1e9) return (n / 1e6).toFixed(2) + " MB/s";
  return (n / 1e9).toFixed(2) + " GB/s";
}

function renderIfaceLiveBars(rows) {
  const box = $("#iface-live-bars");
  if (!box) return;
  const list = Array.isArray(rows) ? rows.slice() : [];
  list.sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
  if (!list.length) {
    box.innerHTML = t("traffic.no_iface");
    return;
  }
  const max = Math.max(1, ...list.map((r) => Number(r.total_bps) || 0));
  const byId = new Map();
  box.querySelectorAll('.iface-live-row[data-id]').forEach((el) => byId.set(el.dataset.id, el));
  const keep = new Set();
  for (const r of list) {
    const id = String(r.id || "");
    keep.add(id);
    const total = Number(r.total_bps) || 0;
    const pct = Math.min(100, Math.round((total / max) * 100));
    let row = byId.get(id);
    if (!row) {
      row = document.createElement('div');
      row.className = 'iface-live-row';
      row.dataset.id = id;
      row.innerHTML = '<div class="iface-live-name"></div><div class="iface-live-track"><div class="iface-live-fill"></div></div><div class="iface-live-rate"></div>';
      box.appendChild(row);
    }
    const name = row.querySelector('.iface-live-name');
    const fill = row.querySelector('.iface-live-fill');
    const rate = row.querySelector('.iface-live-rate');
    if (name) name.innerHTML = escHtml(r.label || r.id) + ' <code>' + escHtml(id) + '</code>';
    if (fill) { fill.style.width = pct + '%'; fill.classList.toggle('is-hot', pct >= 80); }
    if (rate) rate.textContent = formatBitrate(total);
  }
  byId.forEach((el, id) => { if (!keep.has(id)) el.remove(); });
  const hint = box.querySelector(':scope > .hint');
  if (hint) hint.remove();
  list.forEach((r) => {
    const el = box.querySelector('.iface-live-row[data-id="' + CSS.escape(String(r.id || '')) + '"]');
    if (el) box.appendChild(el);
  });
}

async function refreshIfaceLive() {
  const panel = $("#panel-overview");
  if (!panel || !panel.classList.contains("active")) return;
  try {
    const data = await api("/api/traffic/live");
    if (!data) return;
    renderIfaceLiveBars(data.interfaces || []);
    const hint = $("#iface-live-updated");
    if (hint) {
      const ts = data.updated_at ? new Date(data.updated_at).toLocaleTimeString(uiLocale()) : "—";
      hint.textContent = t("common.now_mid") + ts;
    }
  } catch (e) {}
}

function startIfaceLivePolling() {
  stopIfaceLivePolling();
  refreshIfaceLive();
  ifaceLiveTimer = setInterval(refreshIfaceLive, 2500);
}
function stopIfaceLivePolling() {
  if (ifaceLiveTimer) { clearInterval(ifaceLiveTimer); ifaceLiveTimer = null; }
}

if (typeof loadDashboard === "function") {
  const _loadDashboardOrig = loadDashboard;
  loadDashboard = async function () {
    await _loadDashboardOrig.apply(this, arguments);
    if ($("#panel-overview")?.classList.contains("active")) refreshIfaceLive();
  };
}

if (typeof switchTab === "function") {
  const _switchTabOrig = switchTab;
  switchTab = function (id) {
    const r = _switchTabOrig.apply(this, arguments);
    if (id === "overview") startIfaceLivePolling();
    else stopIfaceLivePolling();
    return r;
  };
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopIfaceLivePolling();
  else if ($("#panel-overview")?.classList.contains("active")) startIfaceLivePolling();
});

if ($("#panel-overview")?.classList.contains("active")) startIfaceLivePolling();
