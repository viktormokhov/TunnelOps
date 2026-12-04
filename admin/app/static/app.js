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
