// Split from app.js monolith — classic globals, load order matters.
function renderClientExitSelect(vpnIp) {
  const choices = clientsSettings.route_choices || routingSettings.route_choices || [];
  const current = clientExitsState.get(vpnIp) || "";
  const defaultId = clientsSettings.default_exit || routingSettings.default_exit || "";
  const defaultLabel = routeLabel(defaultId) || defaultId || "default";
  const opts = [`${t("s.512235392c")}${escHtml(defaultLabel)}</option>`]
    .concat(choices.map((c) =>
      `<option value="${c.id}" ${current === c.id ? "selected" : ""}>${escHtml(c.label)}</option>`
    ));
  return `<select class="client-exit-select" data-vpn="${escHtml(vpnIp)}${t("s.3781c411db")}${escHtml(current ? routeLabel(current) : defaultLabel)}">${opts.join("")}</select>`;
}

function clientPolicyKey(row) {
  if (!row) return "";
  if (row.tunnel_type === "vless") return row.client_id || "";
  return row.vpn_ip || "";
}

function clientMatchesFilters(row) {
  if (clientsColFilters.amnezia.size) {
    const name = row.amnezia_name || row.display_name || "";
    if (!clientsColFilters.amnezia.has(name)) return false;
  }
  if (clientsColFilters.vpn_ip.size && !clientsColFilters.vpn_ip.has(row.vpn_ip || "")) return false;
  if (clientsColFilters.real_ip.size && !clientsColFilters.real_ip.has(row.real_ip || "")) return false;
  if (clientsColFilters.exit.size) {
    const exit = clientExitsState.get(clientPolicyKey(row)) || "";
    if (!clientsColFilters.exit.has(exit)) return false;
  }
  return true;
}

const RATE_PRESETS = [10, 50, 100, 500];
const RATE_STEP = 10;

function syncRateLimitState(vpnIp, field, raw) {
  const current = clientRateLimitsState.get(vpnIp) || { download_mbit: "", upload_mbit: "" };
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    current[field] = "";
  } else {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return;
    current[field] = Math.min(10000, Math.round(num));
  }
  if (!current.download_mbit && !current.upload_mbit) {
    clientRateLimitsState.delete(vpnIp);
  } else {
    clientRateLimitsState.set(vpnIp, current);
  }
  updateRateLimitUi(vpnIp);
}

function adjustRateLimit(vpnIp, field, delta) {
  const current = clientRateLimitsState.get(vpnIp) || { download_mbit: "", upload_mbit: "" };
  const base = current[field] === "" || current[field] == null ? 0 : Number(current[field]);
  const next = Math.min(10000, Math.max(1, (base || 0) + delta));
  current[field] = next;
  clientRateLimitsState.set(vpnIp, current);
  updateRateLimitUi(vpnIp);
}

function setRateLimitValue(vpnIp, field, value) {
  syncRateLimitState(vpnIp, field, value);
}

function clearRateLimits(vpnIp) {
  clientRateLimitsState.delete(vpnIp);
  updateRateLimitUi(vpnIp);
}

function rateLimitSummary(vpnIp) {
  const limits = clientRateLimitsState.get(vpnIp) || {};
  const dl = limits.download_mbit;
  const ul = limits.upload_mbit;
  if (!dl && !ul) return { text: "∞", limited: false };
  const parts = [];
  if (dl) parts.push(`↓${dl}`);
  if (ul) parts.push(`↑${ul}`);
  return { text: parts.join(" "), limited: true };
}

function updateRateLimitBadge(vpnIp) {
  const btn = document.querySelector(`.rate-limit-open-btn[data-vpn="${CSS.escape(vpnIp)}"]`);
  if (!btn) return;
  const { text, limited } = rateLimitSummary(vpnIp);
  btn.classList.toggle("is-limited", limited);
  const badge = btn.querySelector(".cd-nav-badge");
  const hint = btn.querySelector(".cd-nav-hint");
  if (badge) {
    badge.textContent = text;
    badge.classList.toggle("has-value", limited);
    badge.classList.toggle("is-accent", limited);
  } else {
    btn.textContent = `⏱ ${text}`;
  }
  if (hint) hint.textContent = limited ? `${text} Mbit/s` : t("clients.no_limit");
}

function updateRateLimitWidget(vpnIp) {
  const widget = document.querySelector(`.rate-limit-widget[data-vpn="${CSS.escape(vpnIp)}"]`);
  if (!widget) return;
  const limits = clientRateLimitsState.get(vpnIp) || {};
  for (const field of ["download_mbit", "upload_mbit"]) {
    const row = widget.querySelector(`.rate-limit-row[data-field="${field}"]`);
    const input = widget.querySelector(`.rate-value-input[data-field="${field}"]`);
    const val = limits[field] ?? "";
    if (input) input.value = val === "" ? "" : String(val);
    if (row) row.classList.toggle("is-active", val !== "" && val != null);
  }
  widget.classList.toggle("is-limited", Boolean(limits.download_mbit || limits.upload_mbit));
}

function updateRateLimitUi(vpnIp) {
  updateRateLimitWidget(vpnIp);
  updateRateLimitBadge(vpnIp);
}

function openRateLimitModal(vpnIp, name) {
  rateLimitModalVpn = vpnIp;
  $("#rate-limit-modal-title").textContent = t("clients.rate_limit");
  $("#rate-limit-modal-subtitle").textContent = `${name} · ${vpnIp}`;
  const body = $("#rate-limit-modal-body");
  body.innerHTML = `${t("s.780f546ee5")}${renderRateLimitWidget(vpnIp)}`;
  bindRateLimitControls(body);
  $("#rate-limit-modal").classList.remove("hidden");
}

function closeRateLimitModal() {
  $("#rate-limit-modal")?.classList.add("hidden");
  rateLimitModalVpn = null;
}

function applyRateLimitModal() {
  if (rateLimitModalVpn) updateRateLimitBadge(rateLimitModalVpn);
  closeRateLimitModal();
}

function renderRateLimitRow(vpnIp, field, dir, title, limits) {
  const val = limits[field] ?? "";
  const active = val !== "" && val != null ? " is-active" : "";
  const presets = RATE_PRESETS.map(
    (p) => `<button type="button" class="rate-preset-chip" data-vpn="${escHtml(vpnIp)}" data-field="${field}" data-value="${p}">${p}</button>`
  ).join("");
  return `<div class="rate-limit-row${active}" data-field="${field}">
    <span class="rate-dir rate-dir-${dir}" title="${escHtml(title)}">${dir === "down" ? "↓" : "↑"}</span>
    <div class="rate-stepper">
      <button type="button" class="rate-step-btn" data-vpn="${escHtml(vpnIp)}" data-field="${field}" data-delta="-${RATE_STEP}${t("s.e1207baaed")}${escHtml(vpnIp)}" data-field="${field}" min="1" max="10000" step="1" placeholder="∞" value="${val === "" ? "" : escHtml(String(val))}">
      <button type="button" class="rate-step-btn" data-vpn="${escHtml(vpnIp)}" data-field="${field}" data-delta="${RATE_STEP}${t("s.12ef5efe0e")}${presets}</div>
  </div>`;
}

function renderRateLimitWidget(vpnIp) {
  const limits = clientRateLimitsState.get(vpnIp) || {};
  const limited = limits.download_mbit || limits.upload_mbit ? " is-limited" : "";
  return `<div class="rate-limit-widget${limited}" data-vpn="${escHtml(vpnIp)}">
    ${renderRateLimitRow(vpnIp, "download_mbit", "down", t("s.432222dc88"), limits)}
    ${renderRateLimitRow(vpnIp, "upload_mbit", "up", t("s.b62739c86d"), limits)}
    <button type="button" class="rate-clear-btn" data-vpn="${escHtml(vpnIp)}${t("s.285ca4e7d2")}`;
}

function bindRateLimitControls(root) {
  root.querySelectorAll(".rate-step-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      adjustRateLimit(btn.dataset.vpn, btn.dataset.field, Number(btn.dataset.delta));
    });
  });
  root.querySelectorAll(".rate-value-input").forEach((input) => {
    input.addEventListener("change", () => syncRateLimitState(input.dataset.vpn, input.dataset.field, input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        adjustRateLimit(input.dataset.vpn, input.dataset.field, RATE_STEP);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        adjustRateLimit(input.dataset.vpn, input.dataset.field, -RATE_STEP);
      }
    });
  });
  root.querySelectorAll(".rate-preset-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      setRateLimitValue(btn.dataset.vpn, btn.dataset.field, btn.dataset.value);
    });
  });
  root.querySelectorAll(".rate-clear-btn").forEach((btn) => {
    btn.addEventListener("click", () => clearRateLimits(btn.dataset.vpn));
  });
}

window.renderClientsTable = function renderClientsTable() {
  renderClientsHead();
  renderClientsBody();
}

function clientPolicyFlagsHtml(policyKey, { isVless = false } = {}) {
  if (!policyKey) return "";
  const flags = [];
  const blocks = clientBlocksState.get(policyKey) || new Set();
  if (blocks.size) {
    const list = [...blocks].join(", ");
    const label = isVless ? "blocks" : "nDPI";
    flags.push(`<span class="client-flag client-flag-ndpi" title="${label}: ${escHtml(list)}">${label} ${blocks.size}</span>`);
  }
  const sites = clientSiteBlocksState.get(policyKey) || [];
  if (sites.length) {
    flags.push(`${t("s.fa5acacd23")}${escHtml(sites.join(", "))}">sites ${sites.length}</span>`);
  }
  const exitId = clientExitsState.get(policyKey) || "";
  if (exitId) {
    const color = typeof exitColor === "function" ? (exitColor(exitId) || "") : "";
    const label = typeof routeLabel === "function" ? routeLabel(exitId) : exitId;
    const style = color ? ` style="--flag-color:${escHtml(color)}"` : "";
    const allTraffic = typeof clientAllTrafficState !== "undefined" && clientAllTrafficState.has(policyKey);
    flags.push(
      `<span class="client-flag client-flag-exit${allTraffic ? " is-all" : ""}"${style} title="Exit: ${escHtml(label)}${allTraffic ? t("s.d6a3b8a2b5") : ""}">${escHtml(label)}${allTraffic ? " · all" : ""}</span>`
    );
  } else if (typeof clientAllTrafficState !== "undefined" && clientAllTrafficState.has(policyKey)) {
    flags.push(t("s.1935420ffb"));
  }
  if (!isVless) {
    const { text: rateText, limited } = rateLimitSummary(policyKey);
    if (limited) {
      flags.push(`${t("s.c52cfe8fd8")}${escHtml(rateText)}</span>`);
    }
  }
  const routes = (window.clientRoutesState && window.clientRoutesState.get(policyKey)) || [];
  if (routes.length) {
    flags.push(`${t("s.591f2ab2b8")}${routes.length}">routes ${routes.length}</span>`);
  }
  if (!isVless) {
    const policy = (typeof clientsSettings !== "undefined" && clientsSettings.access_policy) || {};
    const lanFeature = !!(clientsSettings?.features?.lan_access);
    const lanAllow = new Set(policy.lan_allow || (clientsSettings.lan_access || {}).allow || []);
    if (lanFeature && lanAllow.has(policyKey)) {
      flags.push(t("s.2e6a532325"));
    }
    const adminIps = new Set(policy.admin_ips || []);
    if (adminIps.has(policyKey)) {
      flags.push(t("s.11d4079456"));
    }
  }
  if (!flags.length) return "";
  return `<span class="client-flags">${flags.join("")}</span>`;
}

function renderClientsBody() {
  const tbody = $("#clients-body");
  const rows = (clientsSettings.clients || []).filter(clientMatchesFilters);
  if (!rows.length) {
    tbody.innerHTML = t("s.6a6f34a200");
    return;
  }
  tbody.innerHTML = rows.map((row) => {
    const isWg = row.tunnel_type === "wireguard";
    const isVless = row.tunnel_type === "vless";
    const enableKey = isVless ? row.client_id : row.vpn_ip;
    const enabled = enableKey ? clientEnabledState.get(enableKey) !== false : true;
    const vlessCfg = clientProtocolCfg("vless_reality");
    const vlessOff = isVless && !vlessCfg.enabled;
    const rowClass = [
      "client-row-clickable",
      enabled ? "" : "is-disabled",
      vlessOff ? "is-proto-offline" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const amPort = clientProtocolCfg("amnezia").listen_port || "—";
    const wgPort = clientProtocolCfg("wireguard").listen_port || "—";
    const vlessPort = vlessCfg.listen_port || "—";
    const typePill = isVless
      ? `<span class="health-pill health-pill-sm tunnel-vless${vlessOff ? " is-off" : ""}" title="VLESS :${escHtml(String(vlessPort))}${vlessOff ? " · off" : ""}">VLESS${vlessOff ? " · off" : ""}</span>`
      : isWg
      ? `<span class="health-pill health-pill-sm tunnel-wg" title="WireGuard :${escHtml(String(wgPort))}">WG</span>`
      : `<span class="health-pill health-pill-sm tunnel-awg" title="AmneziaWG :${escHtml(String(amPort))}">Amnezia</span>`;
    const flags = clientPolicyFlagsHtml(enableKey, { isVless });
    const amnezia = row.amnezia_name
      ? `<span class="client-name-cell"><span class="client-name">${escHtml(row.amnezia_name)}</span>${flags}</span>`
      : `<span class="client-name-cell"><span class="muted">—</span>${flags}</span>`;
    const real = renderClientRealIpCell(row);
    const handshake = vlessOff
      ? `<span class="muted">${escHtml(t("clients.proto_off") || "протокол выключен")}</span>`
      : renderHandshakeCell(row.handshake_age_sec, row.latest_handshake_unix);
    const statusCell = enableKey
      ? `<label class="client-enabled-toggle" title="${enabled ? t("clients.is_on") : t("clients.is_off")}">
          <input type="checkbox" class="ui-toggle client-enabled-check" data-vpn="${escHtml(enableKey)}" data-tunnel="${isVless ? "vless" : ""}" ${enabled ? "checked" : ""}>
          <span class="toggle-ui"></span>
        </label>`
      : '<span class="muted">—</span>';
    const displayName = escHtml(row.display_name || row.amnezia_name || row.vpn_ip || "");
    const tunnel = escHtml(row.tunnel_type || "");
    return `<tr class="${rowClass}" data-vpn="${escHtml(row.vpn_ip || "")}" data-name="${displayName}" data-client-id="${escHtml(row.client_id || "")}" data-tunnel="${tunnel}" data-reserved="${row.reserved ? "1" : ""}${t("s.f7ab13c56a")}${amnezia}${t("s.0ae91a100a")}${typePill}</td>
      <td data-label="Handshake">${handshake}</td>
      <td data-label="VPN IP"><code class="client-vpn-ip">${row.vpn_ip || "—"}${t("s.e5440b8324")}${real}${t("s.c6fa0d6147")}${statusCell}</td>
    </tr>`;
  }).join("");

  $$(".client-alias-input", tbody).forEach((input) => {
    input.addEventListener("click", (e) => e.stopPropagation());
  });
  $$(".client-enabled-toggle", tbody).forEach((label) => {
    label.addEventListener("click", (e) => e.stopPropagation());
  });
  $$(".client-enabled-check", tbody).forEach((input) => {
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("change", (e) => {
      e.stopPropagation();
      const vpnIp = input.dataset.vpn;
      const enabled = input.checked;
      if (input.dataset.tunnel === "vless" || isVlessPolicyKey(vpnIp)) {
        clientEnabledState.set(vpnIp, enabled);
        const tr = input.closest("tr");
        tr?.classList.toggle("is-disabled", !enabled);
        // Persist with the rest of client settings (apply → auth_user reject).
        saveClientsSettings();
        return;
      }
      toggleClientEnabled(vpnIp, enabled, input);
    });
  });
  $$("tr.client-row-clickable", tbody).forEach((tr) => {
    tr.addEventListener("click", () => {
      const clientId = tr.dataset.clientId || "";
      const tunnel = tr.dataset.tunnel || "";
      const vpnIp = tr.dataset.vpn || "";
      if (!vpnIp && !(tunnel === "vless" && clientId)) return;
      openClientDetailModal(vpnIp, tr.dataset.name, {
        clientId,
        reserved: tr.dataset.reserved === "1",
        tunnelType: tunnel,
      });
    });
  });
}

async function toggleClientEnabled(vpnIp, enabled, input) {
  if (!vpnIp) return;
  const label = input?.closest(".client-enabled-toggle");
  const row = input?.closest("tr");
  const status = $("#clients-status");
  if (label) label.classList.add("is-saving");
  if (status) status.textContent = enabled ? t("clients.enabling") : t("clients.disabling");
  try {
    const data = await api(`/api/clients/${encodeURIComponent(vpnIp)}/enabled`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    if (!data) {
      if (input) input.checked = !enabled;
      if (status) status.textContent = t("common.error");
      return;
    }
    clientEnabledState.set(vpnIp, enabled);
    clientsSettings.disabled = data.disabled || [];
    if (data.clients) clientsSettings.clients = data.clients;
    if (row) row.classList.toggle("is-disabled", !enabled);
    if (label) label.title = enabled ? t("clients.is_on") : t("clients.is_off");
    if (status) status.textContent = enabled ? t("clients.enabled") : t("clients.disabled");
  } catch (err) {
    if (input) input.checked = !enabled;
    if (status) status.textContent = t("common.error");
    showError(`${t("common.could_not")}${enabled ? t("s.e6dcc2cdd6") : t("s.1f42fcc80f")}${t("clients.client_mid")}${err.message || err}`);
  } finally {
    if (label) label.classList.remove("is-saving");
  }
}

function closeSitesModal() {
  $("#sites-modal")?.classList.add("hidden");
  sitesModalVpn = null;
}

async function loadSitesModalData() {
  if (!sitesModalVpn) return;
  const hint = $("#sites-modal-hint");
  const body = $("#sites-modal-body");
  if (hint) hint.textContent = t("common.loading");
  if (body) body.innerHTML = '<tr><td colspan="3" class="muted">…</td></tr>';
  const params = new URLSearchParams({
    period: sitesModalPeriod,
    vpn_ip: sitesModalVpn,
    limit: "10",
  });
  const data = await api(`/api/clients/site-stats?${params}`);
  if (!data) return;
  const client = (data.clients || [])[0];
  const sites = client?.sites || [];
  if (hint) {
    const periodLabel = { day: t("period.day_lower"), week: t("period.week_lower"), month: t("period.month_lower") }[data.period] || data.period;
    hint.textContent = sites.length
      ? `${t("common.period")}${periodLabel}${t("s.e2c5e517b7")}`
      : `${t("common.no_data_for")}${periodLabel}${t("s.e1293b5e4d")}`;
  }
  if (!body) return;
  if (!sites.length) {
    body.innerHTML = t("s.0c7e1db6ac");
    return;
  }
  body.innerHTML = sites.map((row, idx) => `<tr>
    <td>${idx + 1}</td>
    <td>${escHtml(row.site)}</td>
    <td>${formatBytes(row.bytes || 0)}</td>
  </tr>`).join("");
}

function openSitesModal(vpnIp, name) {
  sitesModalVpn = vpnIp;
  sitesModalPeriod = "day";
  $("#sites-modal-title").textContent = t("clients.top_sites");
  $$("#sites-period-tabs .period-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.period === "day");
  });
  $("#sites-modal").classList.remove("hidden");
  loadSitesModalData();
}

function closeDestModal() {
  $("#dest-modal")?.classList.add("hidden");
  destModalVpn = null;
  destModalAddresses = [];
  destModalPage = 0;
}

function renderDestModalPage() {
  const body = $("#dest-modal-body");
  const prev = $("#dest-modal-prev");
  const next = $("#dest-modal-next");
  const info = $("#dest-modal-page-info");
  const pager = $("#dest-modal-pager");
  const total = destModalAddresses.length;
  const pages = Math.max(1, Math.ceil(total / DEST_MODAL_PAGE_SIZE));
  if (destModalPage >= pages) destModalPage = pages - 1;
  if (destModalPage < 0) destModalPage = 0;
  if (pager) pager.classList.toggle("hidden", total <= DEST_MODAL_PAGE_SIZE);
  if (!body) return;
  if (!total) {
    body.innerHTML = t("s.f464bd9276");
    if (prev) prev.disabled = true;
    if (next) next.disabled = true;
    if (info) info.textContent = "";
    return;
  }
  const start = destModalPage * DEST_MODAL_PAGE_SIZE;
  const slice = destModalAddresses.slice(start, start + DEST_MODAL_PAGE_SIZE);
  body.innerHTML = slice.map((row, idx) => `<tr>
      <td>${start + idx + 1}</td>
      <td><code>${escHtml(row.address || "—")}</code></td>
      <td>${escHtml(row.provider || "—")}</td>
      <td>${renderCountryCell(row)}</td>
      <td>${escHtml(row.first_seen || "—")}</td>
      <td>${escHtml(row.last_seen || "—")}</td>
    </tr>`).join("");
  if (prev) prev.disabled = destModalPage <= 0;
  if (next) next.disabled = destModalPage >= pages - 1;
  if (info) {
    info.textContent = `${start + 1}–${start + slice.length}${t("common.of")}${total}`;
  }
}

async function loadDestModalData() {
  if (!destModalVpn) return;
  const hint = $("#dest-modal-hint");
  const body = $("#dest-modal-body");
  if (hint) hint.textContent = t("common.loading");
  if (body) body.innerHTML = '<tr><td colspan="6" class="muted">…</td></tr>';
  const params = new URLSearchParams({
    vpn_ip: destModalVpn,
    limit: "100",
  });
  const data = await api(`/api/clients/dest-history?${params}`);
  if (!data) return;
  const client = (data.clients || [])[0];
  destModalAddresses = client?.addresses || client?.destinations || [];
  destModalPage = 0;
  if (hint) {
    hint.textContent = destModalAddresses.length
      ? t("s.c280963411")
      : t("s.96d9b9d4df");
  }
  renderDestModalPage();
}

function openDestModal(vpnIp, name) {
  destModalVpn = vpnIp;
  destModalAddresses = [];
  destModalPage = 0;
  $("#dest-modal-title").textContent = t("clients.dest_title");
  $("#dest-modal").classList.remove("hidden");
  loadDestModalData();
}

const CLEAR_SCOPE_LABELS = {
  sites: t("clients.top_sites_lower"),
  dest: t("clients.dest_lower"),
  traffic: t("traffic.period_counters"),
  all: t("traffic.all_stats"),
};

async function clearClientStats(vpnIp, { scope = "all", reloadSites = false, reloadDest = false, button } = {}) {
  if (!vpnIp) return;
  const what = CLEAR_SCOPE_LABELS[scope] || scope;
  if (!confirm(`${t("common.clear_sp")}${what}${t("clients.for_client")}${vpnIp}?`)) {
    return;
  }
  await withButtonSaving(button, async () => {
    const data = await api(`/api/clients/${encodeURIComponent(vpnIp)}/clear-stats`, {
      method: "POST",
      body: JSON.stringify({ scope }),
    });
    if (!data) return;
    if (reloadSites) await loadSitesModalData();
    if (reloadDest) await loadDestModalData();
    if (scope === "traffic" || scope === "all") {
      await loadTraffic();
      renderClientsTable();
    }
    const hintId = reloadSites ? "sites-modal-hint" : reloadDest ? "dest-modal-hint" : null;
    if (hintId) {
      const hint = $(`#${hintId}`);
      if (hint) hint.textContent = t("common.cleared");
    }
  });
}

function collectAliasesFromTable() {
  return $$(".client-alias-input")
    .map((input) => ({
      vpn_ip: input.dataset.vpn,
      alias: input.value.trim(),
    }))
    .filter((row) => row.vpn_ip && row.alias);
}

function collectBlocksPayload() {
  return [...clientBlocksState.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, protos]) => ({
      vpn_ip,
      protocols: [...protos].sort(),
    }))
    .filter((row) => row.protocols.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectSiteBlocksPayload() {
  return [...clientSiteBlocksState.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, domains]) => ({
      vpn_ip,
      domains: [...domains].sort(),
    }))
    .filter((row) => row.domains.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectClientExitsPayload() {
  const ips = new Set([...clientExitsState.keys(), ...clientAllTrafficState]);
  return [...ips]
    .filter((vpn_ip) => !isVlessPolicyKey(vpn_ip))
    .map((vpn_ip) => {
      const exit = clientExitsState.get(vpn_ip) || "";
      const all_traffic = clientAllTrafficState.has(vpn_ip);
      if (!exit && !all_traffic) return null;
      const row = { vpn_ip, exit };
      if (all_traffic) row.all_traffic = true;
      return row;
    })
    .filter(Boolean)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectVlessPoliciesPayload() {
  const ids = new Set();
  for (const row of clientsSettings.clients || []) {
    if (row.tunnel_type === "vless" && row.client_id) ids.add(row.client_id);
  }
  for (const key of clientExitsState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of clientSiteBlocksState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of clientAllTrafficState) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of (window.clientRoutesState || new Map()).keys()) {
    if (isVlessPolicyKey(key)) ids.add(key);
  }
  for (const key of clientEnabledState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  return [...ids]
    .map((client_id) => {
      const row = (clientsSettings.clients || []).find((c) => c.client_id === client_id);
      return {
        client_id,
        alias: row?.alias || "",
        enabled: clientEnabledState.get(client_id) !== false,
        exit: clientExitsState.get(client_id) || "",
        all_traffic: clientAllTrafficState.has(client_id),
        routes: [...(window.clientRoutesState?.get(client_id) || [])].map((r) => ({
          route: r.route || r.exit || "",
          domains: [...(r.domains || [])],
          cidrs: [...(r.cidrs || [])],
        })),
        site_blocks: [...(clientSiteBlocksState.get(client_id) || [])],
        blocks: [...(clientBlocksState.get(client_id) || [])],
      };
    })
    .sort((a, b) => a.client_id.localeCompare(b.client_id));
}

function collectRateLimitsPayload() {
  return [...clientRateLimitsState.entries()]
    .map(([vpn_ip, lim]) => {
      const row = { vpn_ip };
      if (lim.download_mbit) row.download_mbit = lim.download_mbit;
      if (lim.upload_mbit) row.upload_mbit = lim.upload_mbit;
      return row;
    })
    .filter((row) => row.download_mbit || row.upload_mbit)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function renderBlockModalGrid(filter = "") {
  const grid = $("#block-protocol-grid");
  const q = filter.trim().toLowerCase();
  const catalog = clientsSettings.ndpi_catalog || [];
  const filtered = catalog.filter((p) =>
    !q || p.id.includes(q) || p.label.toLowerCase().includes(q)
  );
  if (!filtered.length) {
    grid.innerHTML = t("proto.none_found");
    return;
  }
  grid.innerHTML = filtered.map((proto) => {
    const checked = blockModalSelection.has(proto.id) ? "checked" : "";
    return `<label class="proto-toggle">
      <input type="checkbox" class="ui-toggle proto-check" data-proto="${escHtml(proto.id)}" ${checked}>
      <span class="toggle-ui"></span>
      <span class="proto-label" title="${escHtml(proto.id)}">${escHtml(proto.label)}</span>
    </label>`;
  }).join("");
  $$(".proto-check", grid).forEach((input) => {
    input.addEventListener("change", () => {
      const id = input.dataset.proto;
      if (input.checked) blockModalSelection.add(id);
      else blockModalSelection.delete(id);
      updateBlockModalCount();
      updateBlockModalAllCheckbox();
    });
  });
  updateBlockModalCount();
  updateBlockModalAllCheckbox();
}

function renderBlockPresets() {
  const box = $("#block-presets");
  const catalog = clientsSettings.block_catalog || [];
  if (!catalog.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = t("s.b7dfe1ba71") + catalog.map((cat) =>
    `<button type="button" class="preset-chip" data-category="${escHtml(cat.id)}" title="${escHtml(cat.hint || "")}">${escHtml(cat.label)}</button>`
  ).join("");
  $$(".preset-chip", box).forEach((btn) => {
    btn.addEventListener("click", () => {
      const proto = CATEGORY_TO_NDPI[btn.dataset.category];
      if (proto) {
        blockModalSelection.add(proto);
        renderBlockModalGrid($("#block-modal-search").value);
      }
    });
  });
}

function updateBlockModalCount() {
  $("#block-modal-count").textContent = `${t("common.selected")}${blockModalSelection.size}`;
}

function updateBlockModalAllCheckbox() {
  const input = $("#block-modal-all");
  if (!input) return;
  const catalog = clientsSettings.ndpi_catalog || [];
  const total = catalog.length;
  const selected = catalog.filter((p) => blockModalSelection.has(p.id)).length;
  input.checked = total > 0 && selected === total;
  input.indeterminate = selected > 0 && selected < total;
}

function toggleBlockModalAll(checked) {
  const catalog = clientsSettings.ndpi_catalog || [];
  if (checked) {
    for (const proto of catalog) blockModalSelection.add(proto.id);
  } else {
    blockModalSelection.clear();
  }
  renderBlockModalGrid($("#block-modal-search")?.value || "");
}

function openBlockModal(vpnIp, name) {
  blockModalVpn = vpnIp;
  blockModalSelection = new Set(clientBlocksState.get(vpnIp) || []);
  $("#block-modal-title").textContent = t("blocks.title");
  $("#block-modal-subtitle").textContent = vpnIp ? `${name} · ${vpnIp}` : String(name || "");
  $("#block-modal-search").value = "";
  renderBlockPresets();
  renderBlockModalGrid();
  $("#block-modal").classList.remove("hidden");
}

function closeBlockModal() {
  $("#block-modal").classList.add("hidden");
  blockModalVpn = null;
}

function applyBlockModal() {
  if (blockModalVpn) {
    clientBlocksState.set(blockModalVpn, new Set(blockModalSelection));
    renderClientsTable();
  }
  closeBlockModal();
}

function normalizeSiteDomainInput(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s.startsWith("#") || /\s|\/|:/.test(s)) return null;
  const suffix = s.startsWith(".");
  const host = s.replace(/^\.+/, "");
  if (!host || !/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(host)) {
    return null;
  }
  return suffix ? `.${host}` : host;
}

function renderSiteBlockList() {
  const list = $("#site-block-list");
  const count = $("#site-block-modal-count");
  if (!list) return;
  if (!siteBlockModalList.length) {
    list.innerHTML = t("common.list_empty_li");
  } else {
    list.innerHTML = siteBlockModalList.map((dom, idx) =>
      `<li class="site-block-item">
        <code title="${dom.startsWith(".") ? t("s.949b2da14e") : t("s.eaf20501da")}">${escHtml(dom)}</code>
        <button type="button" class="site-block-remove" data-idx="${idx}${t("s.aaab5a526f")}`
    ).join("");
    $$(".site-block-remove", list).forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.idx);
        siteBlockModalList = siteBlockModalList.filter((_, i) => i !== idx);
        renderSiteBlockList();
      });
    });
  }
  if (count) count.textContent = `${t("geo.count_prefix")}${siteBlockModalList.length}`;
}

function addSiteBlockDomain() {
  const input = $("#site-block-input");
  const dom = normalizeSiteDomainInput(input?.value || "");
  if (!dom) {
    showError(t("err.bad_domain_example"));
    return;
  }
  if (siteBlockModalList.includes(dom)) {
    input.value = "";
    return;
  }
  siteBlockModalList = [...siteBlockModalList, dom].sort();
  if (input) input.value = "";
  renderSiteBlockList();
}

function openSiteBlockModal(vpnIp, name) {
  siteBlockModalVpn = vpnIp;
  siteBlockModalList = [...(clientSiteBlocksState.get(vpnIp) || [])].sort();
  $("#site-block-modal-title").textContent = t("blocks.site_title");
  $("#site-block-modal-subtitle").textContent = `${name} · ${vpnIp}`;
  const input = $("#site-block-input");
  if (input) input.value = "";
  renderSiteBlockList();
  $("#site-block-modal").classList.remove("hidden");
}

function closeSiteBlockModal() {
  $("#site-block-modal")?.classList.add("hidden");
  siteBlockModalVpn = null;
  siteBlockModalList = [];
}

function applySiteBlockModal() {
  if (siteBlockModalVpn) {
    clientSiteBlocksState.set(siteBlockModalVpn, [...siteBlockModalList]);
    renderClientsTable();
  }
  closeSiteBlockModal();
}

let clientConfigQrChunkIndex = 0;

function getClientConfigQrCodes(data) {
  if (Array.isArray(data?.qr_codes) && data.qr_codes.length) {
    return data.qr_codes;
  }
  if (data?.qr_png) {
    return [{ index: 0, total: 1, png: data.qr_png }];
  }
  return [];
}

function renderClientConfigQr(data) {
  const wrap = $("#client-config-qr-wrap");
  const qr = $("#client-config-qr");
  const nav = $("#client-config-qr-nav");
  const page = $("#client-config-qr-page");
  const codes = getClientConfigQrCodes(data);
  if (!codes.length) {
    wrap?.classList.add("hidden");
    nav?.classList.add("hidden");
    if (qr) qr.innerHTML = "";
    return;
  }
  if (clientConfigQrChunkIndex >= codes.length) {
    clientConfigQrChunkIndex = 0;
  }
  const current = codes[clientConfigQrChunkIndex] || codes[0];
  const total = current.total || codes.length;
  wrap?.classList.remove("hidden");
  wrap?.classList.remove("is-qr-collapsed");
  if (qr) {
    qr.innerHTML = `<img src="data:image/png;base64,${current.png}" alt="QR Amnezia ${current.index + 1}/${total}" width="320" height="320" decoding="async">`;
    qr.classList.remove("is-collapsed");
  }
  if (total > 1) {
    nav?.classList.remove("hidden");
    if (page) page.textContent = `QR ${current.index + 1}${t("common.of")}${total}`;
    $("#client-config-qr-prev")?.toggleAttribute("disabled", current.index <= 0);
    $("#client-config-qr-next")?.toggleAttribute("disabled", current.index >= total - 1);
  } else {
    nav?.classList.add("hidden");
  }
}

function updateClientConfigRealityPanel(data) {
  const wrap = $("#client-config-reality-wrap");
  if (!wrap) return;
  const isVless = data?.tunnel_type === "vless";
  wrap.classList.toggle("hidden", !isVless);
  if (!isVless) return;
  const sni = String(data?.server_name || "www.vk.com");
  const dest = String(data?.dest || `${sni}:443`);
  const host = $("#client-config-sni-combo");
  if (host && typeof sniComboFieldHtml === "function") {
    host.innerHTML = sniComboFieldHtml({
      inputId: "client-config-server-name",
      value: sni,
      placeholder: "www.vk.com",
    });
    if (typeof wireSniCombo === "function") {
      wireSniCombo(host, { destInputId: "client-config-dest" });
    }
  } else {
    const sniInput = $("#client-config-server-name");
    if (sniInput) sniInput.value = sni;
  }
  const destInput = $("#client-config-dest");
  if (destInput) destInput.value = dest;
  const status = $("#client-config-reality-status");
  if (status) status.textContent = "";
}

function updateClientConfigMeta(data) {
  const ipEl = $("#client-config-meta-ip");
  const keyEl = $("#client-config-meta-key");
  if (ipEl) {
    ipEl.textContent =
      data?.vpn_ip ||
      (data?.tunnel_type === "vless" ? `${data?.endpoint_host || "—"}:${data?.listen_port || ""}` : "—");
  }
  if (keyEl) {
    const key =
      data?.public_key ||
      data?.client_public_key ||
      data?.pubkey ||
      "";
    const sid = data?.short_id ? ` · sid ${data.short_id}` : "";
    keyEl.textContent = key ? `${key}${sid}` : "—";
    keyEl.title = key ? `${key}${sid}` : "";
  }
  updateClientConfigRealityPanel(data);
}

async function saveClientConfigReality() {
  if (!clientConfigModalId || clientConfigModalData?.tunnel_type !== "vless") return;
  const status = $("#client-config-reality-status");
  const saveBtn = $("#client-config-reality-save");
  const serverName = ($("#client-config-server-name")?.value || "").trim();
  let dest = ($("#client-config-dest")?.value || "").trim();
  if (!serverName) {
    if (status) status.textContent = t("err.reality_sni")?.replace("{name}", "") || "SNI required";
    return;
  }
  if (!dest) dest = `${serverName}:443`;
  if (status) status.textContent = t("common.applying") || "…";
  if (saveBtn) saveBtn.disabled = true;
  try {
    const data = await api("/api/settings/protocols", {
      method: "PUT",
      body: JSON.stringify({
        vless_reality: { server_name: serverName, dest },
      }),
    });
    if (typeof protocolsState !== "undefined" && data?.protocols) {
      protocolsState = data.protocols;
    }
    if (typeof clientsSettings !== "undefined" && data?.protocols) {
      clientsSettings.protocols = data.protocols;
    }
    if (data?.job_id) {
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 700));
        const job = await api(`/api/settings/protocols/jobs/${encodeURIComponent(data.job_id)}`);
        if (!job || job.status === "running" || job.status === "pending") continue;
        if (job.status === "error") {
          throw new Error(t("proto.apply_failed") || "apply failed");
        }
        break;
      }
    }
    const refreshed = await api("/api/amnezia/clients/config", {
      method: "POST",
      body: JSON.stringify({ client_id: clientConfigModalId }),
    });
    if (refreshed) showClientConfigInModal(refreshed);
    if (status) status.textContent = t("common.saved") || "OK";
    if (typeof toast === "function") toast(t("proto.reality_saved") || t("common.saved"), "ok");
  } catch (err) {
    if (status) status.textContent = err.message || t("common.error");
    if (typeof toast === "function") toast(err.message || t("common.error"), "err");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

function formatBytesShort(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(v < 10 * 1024 ? 1 : 0)} KB`;
  return `${(v / 1024 ** 2).toFixed(2)} MB`;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text || ""));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function updateConfigMeta(text) {
  const codeMeta = $("#client-config-code-meta");
  if (!codeMeta) return;
  if (!text) {
    codeMeta.textContent = "";
    codeMeta.removeAttribute("title");
    return;
  }
  const size = formatBytesShort(new TextEncoder().encode(text).length);
  codeMeta.textContent = `${size} · …`;
  try {
    const hash = await sha256Hex(text);
    const short = `${hash.slice(0, 8)}…${hash.slice(-8)}`;
    codeMeta.textContent = `${size} · sha256 ${short}`;
    codeMeta.title = `SHA-256: ${hash}`;
  } catch {
    codeMeta.textContent = size;
    codeMeta.removeAttribute("title");
  }
}

function autoResizeConfigTextarea(textarea) {
  if (!textarea || textarea.classList.contains("hidden")) return;
  textarea.style.height = "auto";
  const minPx = textarea.classList.contains("is-vpn-link") ? 140 : 360;
  textarea.style.height = `${Math.max(minPx, textarea.scrollHeight + 4)}px`;
}

function applyClientConfigFormat() {
  const data = clientConfigModalData;
  const textarea = $("#client-config-text");
  if (!data || !textarea) return;
  const isWg = data.tunnel_type === "wireguard";
  let format = clientConfigFormat;
  if (isWg) format = "native";
  if (format === "vpn" && !data.vpn_link) format = data.native_config ? "native" : "vpn";
  if (format === "vpn-link" && !data.vpn_link) format = "vpn";
  clientConfigFormat = format;

  const useNative = format === "native";
  const useLink = format === "vpn-link";
  const useQr = format === "vpn";
  const text = useNative
    ? (data.native_config || data.vpn_link)
    : (data.vpn_link || data.native_config);
  textarea.value = text || "";
  requestAnimationFrame(() => autoResizeConfigTextarea(textarea));

  $("#client-config-format-vpn")?.classList.toggle("active", useQr);
  $("#client-config-format-vpn-link")?.classList.toggle("active", useLink);
  $("#client-config-format-native")?.classList.toggle("active", useNative);
  $("#client-config-format-vpn")?.setAttribute("aria-selected", String(useQr));
  $("#client-config-format-vpn-link")?.setAttribute("aria-selected", String(useLink));
  $("#client-config-format-native")?.setAttribute("aria-selected", String(useNative));
  $("#client-config-format-vpn")?.classList.toggle("hidden", isWg || !data.vpn_link);
  $("#client-config-format-vpn-link")?.classList.toggle("hidden", isWg || !data.vpn_link);
  $("#client-config-pane-vpn")?.classList.toggle("hidden", !useQr);
  $("#client-config-pane-native")?.classList.toggle("hidden", !useNative);
  const codePanel = $("#client-config-code-panel");
  const codeLabel = $("#client-config-code-label");
  if (codeLabel) {
    codeLabel.textContent = useNative
      ? (isWg ? t("config.wg_conf") : t("config.conf_file"))
      : t("config.vpn_link");
  }
  updateConfigMeta(useQr ? "" : (text || ""));
  codePanel?.classList.toggle("hidden", useQr);
  codePanel?.classList.toggle("is-vpn-link", useLink);
  codePanel?.classList.toggle("is-native-conf", useNative);
  textarea.classList.toggle("hidden", useQr);
  textarea.classList.toggle("is-vpn-link", useLink);
  textarea.classList.toggle("is-native-conf", useNative);
  if (useQr) {
    renderClientConfigQr(data);
  } else {
    $("#client-config-qr-wrap")?.classList.add("hidden");
  }
  const copyBtn = $("#client-config-copy");
  if (copyBtn) {
    copyBtn.textContent = useLink ? t("config.copy_vpn") : useNative ? t("config.copy_conf") : t("common.copy");
    copyBtn.classList.toggle("hidden", useQr);
  }
}

function setClientConfigFormat(format) {
  if (format === "native") clientConfigFormat = "native";
  else if (format === "vpn-link") clientConfigFormat = "vpn-link";
  else clientConfigFormat = "vpn";
  applyClientConfigFormat();
}

function showClientConfigInModal(data) {
  const unavailable = $("#client-config-unavailable");
  const available = $("#client-config-available");
  const textarea = $("#client-config-text");
  const copyBtn = $("#client-config-copy");
  if (!data) {
    clientConfigModalData = null;
    renderClientConfigQr(null);
    available?.classList.add("hidden");
    unavailable?.classList.remove("hidden");
    textarea?.classList.add("hidden");
    if (textarea) textarea.value = "";
    if (copyBtn) copyBtn.disabled = true;
    return;
  }
  const configText = data.vpn_link || data.native_config;
  clientConfigModalData = data;
  if (configText) {
    unavailable?.classList.add("hidden");
    available?.classList.remove("hidden");
    textarea?.classList.remove("hidden");
    if (copyBtn) copyBtn.disabled = false;
    clientConfigQrChunkIndex = 0;
    clientConfigFormat = data.vpn_link ? "vpn" : "native";
    updateClientConfigMeta(data);
    applyClientConfigFormat();
    return;
  }
  renderClientConfigQr(null);
  available?.classList.add("hidden");
  textarea?.classList.add("hidden");
  if (textarea) textarea.value = "";
  if (copyBtn) copyBtn.disabled = true;
  unavailable?.classList.remove("hidden");
}

function closeClientConfigModal() {
  $("#client-config-modal")?.classList.add("hidden");
  clientConfigModalId = null;
  clientConfigModalName = "";
  clientConfigModalData = null;
  $("#client-config-reality-wrap")?.classList.add("hidden");
  renderClientConfigQr(null);
}

function clientProtocolCfg(key) {
  const protos = (typeof protocolsState !== "undefined" && protocolsState)
    || clientsSettings?.protocols
    || {};
  return protos[key] || {};
}

function syncCreateClientTunnelOptions() {
  const fieldset = $("#create-client-tunnel");
  const hint = $("#create-client-hint");
  const submit = $("#create-client-submit");
  if (!fieldset) return [];
  const opts = [];
  const am = clientProtocolCfg("amnezia");
  const wg = clientProtocolCfg("wireguard");
  const vl = clientProtocolCfg("vless_reality");
  if (am.enabled) {
    const port = am.listen_port || "—";
    opts.push({ value: "amnezia", label: `${t("s.75ce4e90c5")}${port}` });
  }
  if (wg.enabled) {
    const port = wg.listen_port || "—";
    opts.push({ value: "wireguard", label: `${t("s.19bf63e732")}${port}` });
  }
  if (vl.enabled) {
    const port = vl.listen_port || "—";
    opts.push({ value: "vless", label: `VLESS :${port}` });
  }
  if (!opts.length) {
    fieldset.innerHTML = t("s.9caa5c3e90");
    if (hint) hint.textContent = t("clients.enable_proto_first");
    if (submit) submit.disabled = true;
    return [];
  }
  fieldset.innerHTML = `${t("s.e926669142")}${opts.map((o, i) => `
    <label class="create-client-tunnel-option">
      <input type="radio" name="create-client-tunnel" value="${escHtml(o.value)}"${i === 0 ? " checked" : ""}>
      <span>${escHtml(o.label)}</span>
    </label>`).join("")}
    <label class="create-client-tunnel-option create-client-share" id="create-client-share-wrap">
      <input type="checkbox" id="create-client-allow-share">
      <span>${escHtml(t("clients.allow_share"))}</span>
    </label>`;
  const syncShare = () => {
    const wrap = $("#create-client-share-wrap");
    const checked = document.querySelector('input[name="create-client-tunnel"]:checked')?.value;
    if (wrap) wrap.classList.toggle("hidden", checked !== "vless");
  };
  fieldset.querySelectorAll('input[name="create-client-tunnel"]').forEach((el) => {
    el.addEventListener("change", syncShare);
  });
  syncShare();
  if (hint) {
    hint.textContent = t("clients.ports_hint");
  }
  if (submit) submit.disabled = false;
  return opts;
}

async function refreshProtocolsForClientsUi() {
  try {
    if (typeof loadProtocolsState === "function") {
      await loadProtocolsState();
    } else {
      const data = await api("/api/settings/protocols");
      if (data && data.protocols) {
        if (typeof protocolsState !== "undefined") protocolsState = data.protocols;
      }
    }
  } catch (_) {
    /* keep whatever is in memory */
  }
  if (typeof protocolsState !== "undefined" && protocolsState && typeof clientsSettings !== "undefined") {
    clientsSettings.protocols = protocolsState;
  }
}

async function openCreateClientModal() {
  const input = $("#create-client-name");
  const err = $("#create-client-error");
  if (err) {
    err.textContent = "";
    err.classList.add("hidden");
  }
  await refreshProtocolsForClientsUi();
  const opts = syncCreateClientTunnelOptions();
  $("#create-client-modal")?.classList.remove("hidden");
  if (!opts.length) return;
  if (input) {
    input.value = "";
    input.focus();
  }
}

function closeCreateClientModal() {
  $("#create-client-modal")?.classList.add("hidden");
}

function showCreatedClientConfig(data, name) {
  clientConfigModalId = data.client_id;
  clientConfigModalName = data.client_name || name || "";
  $("#client-config-modal-title").textContent = clientConfigModalName || t("clients.config");
  $("#client-config-modal-subtitle").textContent = "";
  showClientConfigInModal(data);
  $("#client-config-modal")?.classList.remove("hidden");
}

async function createAmneziaClient() {
  const input = $("#create-client-name");
  const err = $("#create-client-error");
  const name = input?.value?.trim();
  if (err) {
    err.textContent = "";
    err.classList.add("hidden");
  }
  if (!name) {
    input?.focus();
    if (err) {
      err.textContent = t("err.client_name_required");
      err.classList.remove("hidden");
    }
    return;
  }
  const tunnelType =
    document.querySelector('input[name="create-client-tunnel"]:checked')?.value || "amnezia";
  const protos = (typeof protocolsState !== "undefined" && protocolsState)
    || clientsSettings?.protocols
    || {};
  const needKey = tunnelType === "wireguard"
    ? "wireguard"
    : tunnelType === "vless"
      ? "vless_reality"
      : "amnezia";
  if (!(protos[needKey] || {}).enabled) {
    const msg = needKey === "wireguard"
      ? t("clients.enable_wg_first_settings")
      : needKey === "vless_reality"
        ? t("clients.enable_vless_first_settings")
        : t("clients.enable_awg_first_settings");
    if (err) {
      err.textContent = msg;
      err.classList.remove("hidden");
    } else {
      alert(msg);
    }
    return;
  }
  const allowShare = tunnelType === "vless" && !!$("#create-client-allow-share")?.checked;
  const btn = $("#create-client-submit");
  await withButtonSaving(btn, async () => {
    try {
      const data = await api("/api/amnezia/clients", {
        method: "POST",
        body: JSON.stringify({
          name,
          tunnel_type: tunnelType,
          allow_share: allowShare,
        }),
      });
      if (!data?.ok) {
        const msg = data?.message || data?.error || t("clients.create_failed");
        if (err) {
          err.textContent = msg;
          err.classList.remove("hidden");
        } else {
          alert(msg);
        }
        return;
      }
      closeCreateClientModal();
      const row = {
        client_id: data.client_id || "",
        amnezia_name: data.client_name || name,
        display_name: data.client_name || name,
        vpn_ip: data.vpn_ip || "",
        alias: "",
        enabled: true,
        tunnel_type: data.tunnel_type || tunnelType,
        allow_share: !!data.allow_share,
        blocked_protocols: [],
        blocked_sites: [],
        client_routes: [],
        client_exit: "",
        client_exit_all_traffic: false,
      };
      const prev = Array.isArray(clientsSettings.clients) ? clientsSettings.clients : [];
      clientsSettings.clients = [
        row,
        ...prev.filter((r) => r.client_id !== row.client_id && (!(row.vpn_ip) || r.vpn_ip !== row.vpn_ip)),
      ];
      syncClientStateFromSettings();
      renderClientsTable();
      showCreatedClientConfig(data, name);
      const kind = data.tunnel_type === "wireguard"
        ? "WireGuard"
        : data.tunnel_type === "vless"
          ? "VLESS"
          : "Amnezia";
      const where = data.vpn_ip || data.uri || data.client_id || "";
      setPanelStatus("clients", `${t("clients.created")}${kind}: ${data.client_name} → ${where}`);
      loadClientsSettings().catch(() => {});
    } catch (e) {
      const msg = String(e?.message || e || t("clients.create_error_title"));
      if (err) {
        err.textContent = msg;
        err.classList.remove("hidden");
      } else {
        alert(msg);
      }
    }
  });
}

function resetClientConfigModalLoading() {
  clientConfigModalData = null;
  renderClientConfigQr(null);
  $("#client-config-unavailable")?.classList.add("hidden");
  $("#client-config-available")?.classList.add("hidden");
  const textarea = $("#client-config-text");
  if (textarea) {
    textarea.classList.add("hidden");
    textarea.value = "";
  }
  const copyBtn = $("#client-config-copy");
  if (copyBtn) copyBtn.disabled = true;
}

async function openClientConfigModal(clientId, name) {
  clientConfigModalId = clientId;
  clientConfigModalName = name || "";
  $("#client-config-modal-title").textContent = name || t("clients.config");
  $("#client-config-modal-subtitle").textContent = t("config.loading");
  resetClientConfigModalLoading();
  $("#client-config-modal").classList.remove("hidden");
  try {
    const data = await api("/api/amnezia/clients/config", {
      method: "POST",
      body: JSON.stringify({ client_id: clientId }),
    });
    if (data?.ok === false && data.error === "no_stored_key") {
      $("#client-config-modal-subtitle").textContent = "";
      showClientConfigInModal(null);
      return;
    }
    $("#client-config-modal-subtitle").textContent = "";
    showClientConfigInModal(data);
  } catch (err) {
    closeClientConfigModal();
    alert(`${t("config.load_error")}${err.message}`);
  }
}

async function copyClientConfig() {
  const text = $("#client-config-text")?.value?.trim();
  if (!text) return;
  const copyBtn = $("#client-config-copy");
  const prevLabel = copyBtn?.textContent || t("common.copy");
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    $("#client-config-text")?.select();
    document.execCommand("copy");
  }
  if (copyBtn) {
    copyBtn.textContent = t("common.copied");
    copyBtn.classList.add("client-config-copy-done");
    setTimeout(() => {
      copyBtn.textContent = prevLabel;
      copyBtn.classList.remove("client-config-copy-done");
    }, 1800);
  }
}

async function reissueClientConfig() {
  if (!clientConfigModalId) return;
  const name = clientConfigModalName || t("common.client_lower");
  if (!confirm(`${t("clients.reissue_prefix")}${name}${t("clients.reissue_suffix")}`)) {
    return;
  }
  const btn = $("#client-config-reissue");
  await withButtonSaving(btn, async () => {
    const data = await api("/api/amnezia/clients/reissue", {
      method: "POST",
      body: JSON.stringify({ client_id: clientConfigModalId }),
    });
    clientConfigModalId = data.client_id;
    showClientConfigInModal(data);
    await loadClientsSettings();
    const who = data.vpn_ip || data.client_id || data.uuid || "";
    setPanelStatus("clients", `${t("config.reissued")}${data.client_name}${who ? ` → ${who}` : ""}`);
  });
}

async function deleteAmneziaClient(button, clientId, name) {
  if (!clientId) return;
  const label = name || clientId.slice(0, 12);
  const row = (clientsSettings.clients || []).find((r) => r.client_id === clientId);
  const isVless = row?.tunnel_type === "vless";
  const suffix = isVless
    ? t("clients.delete_vless_suffix") || "» (VLESS)?\nURI перестанет работать, клиент будет удалён."
    : t("clients.delete_amnezia_suffix");
  if (!window.confirm(`${t("clients.delete_prefix")}${label}${suffix}`)) return;
  await withButtonSaving(button, async () => {
    try {
      const data = await api("/api/amnezia/clients/delete", {
        method: "POST",
        body: JSON.stringify({ client_id: clientId }),
      });
      if (!data?.ok) {
        throw new Error(data?.error || data?.message || t("clients.delete_not_confirmed"));
      }
      const vpnIp = (data.vpn_ip || "").trim();
      clientsSettings.clients = (clientsSettings.clients || []).filter((row) => {
        if (row.client_id && row.client_id === clientId) return false;
        if (vpnIp && row.vpn_ip === vpnIp) return false;
        return true;
      });
      if (vpnIp && window.clientRoutesState) window.clientRoutesState.delete(vpnIp);
      syncClientStateFromSettings();
      renderClientsTable();
      if (typeof closeClientDetailModal === "function") closeClientDetailModal();
      if (typeof closeClientConfigModal === "function") closeClientConfigModal();
      setPanelStatus("clients", `${t("clients.deleted")}${label}${vpnIp ? ` (${vpnIp})` : ""}`, { ok: true });
      loadClientsSettings().catch(() => {});
    } catch (err) {
      setButtonSaving(button, false);
      alert(`${t("clients.delete_failed")}${err.message}`);
    }
  });
}

async function loadClientsSettings({ button } = {}) {
  const run = async () => {
    const data = await api("/api/clients");
    if (!data) return;
    clientsSettings = data;
    syncClientStateFromSettings();
    renderClientsTable();
    if (typeof fillAccessPolicyForm === "function") {
      fillAccessPolicyForm(data.access_policy || {
        lan_cidr: (data.lan_access || {}).cidr,
        lan_allow: (data.lan_access || {}).allow,
        peer_isolation: true,
        admin_ips: [],
      });
    }
  };
  if (button) {
    await withButtonSaving(button, run);
    return;
  }
  await run();
}

async function saveClientsSettings() {
  const button = $("#save-clients");
  const status = $("#clients-status");
  await withButtonSaving(button, async () => {
    status.textContent = t("common.saving");
    const aliases = collectAliasesFromTable();
    const blocks = collectBlocksPayload();
    const site_blocks = collectSiteBlocksPayload();
    const client_exits = collectClientExitsPayload();
    const client_routes = [];
    for (const [vpn_ip, rows] of (window.clientRoutesState || new Map()).entries()) {
      if (isVlessPolicyKey(vpn_ip)) continue;
      for (const row of rows || []) {
        client_routes.push({ ...row, vpn_ip });
      }
    }
    const vless_policies = collectVlessPoliciesPayload();
    const rate_limits = collectRateLimitsPayload();
    const data = await api("/api/clients", {
      method: "PUT",
      body: JSON.stringify({
        aliases,
        blocks,
        site_blocks,
        client_exits,
        client_routes,
        rate_limits,
        vless_policies,
      }),
    });
    if (!data) return;
    clientsSettings.clients = data.clients || clientsSettings.clients;
    clientsSettings.aliases = data.aliases || aliases;
    clientsSettings.blocks = data.blocks || blocks;
    clientsSettings.site_blocks = data.site_blocks || site_blocks;
    clientsSettings.client_exits = data.client_exits || client_exits;
    clientsSettings.client_routes = data.client_routes || client_routes;
    clientsSettings.rate_limits = data.rate_limits || rate_limits;
    syncClientStateFromSettings();
    const steps = (data.steps || []).join("; ");
    status.textContent = steps || (data.ok ? t("common.saved") : t("common.error"));
    renderClientsTable();
    loadRouting({ live: false });
  });
}

async function loadRoutingSettings(opts = {}) {
  const qs = opts.light ? "?light=1" : "";
  const data = await api(`/api/routing/settings${qs}`);
  if (!data) return;
  const prevTunnelById = Object.fromEntries(
    (routingSettings.exits || [])
      .filter((ex) => ex && ex.id && ex.tunnel_status)
      .map((ex) => [ex.id, ex.tunnel_status])
  );
  for (const ex of data.exits || []) {
    if (!ex.tunnel_status && prevTunnelById[ex.id]) ex.tunnel_status = prevTunnelById[ex.id];
  }
  const tunnelByIface = Object.fromEntries(
    (data.exits || [])
      .filter((ex) => ex.interface && ex.tunnel_status)
      .map((ex) => [ex.interface, ex.tunnel_status])
  );
  routingSettings = data;
  routingSettings.custom_exits = data.custom_exits || [];
  routingSettings.exit_colors = data.exit_colors || {};
  routingSettings.ip_cidr_routes = data.ip_cidr_routes || [];
  routingSettings.fail_closed = data.fail_closed !== false;
  const fcEl = $("#routing-fail-closed");
  if (fcEl) fcEl.checked = routingSettings.fail_closed !== false;
  rebuildRoutingExitsFromState(tunnelByIface);
  renderExitServersTable();
  renderDefaultExitOptions();
  renderDomainRouteSelect();
  renderDomainRoutesTable();
  renderIpCidrExitOptions();
  renderIpCidrRoutesTable();
  resetIpCidrRouteForm();
  if (typeof syncExitGatedNav === "function") syncExitGatedNav();
}

async function saveRoutingSettings({ button, status } = {}) {
  const btn = button || $("#save-routing");
  const st = status || $("#routing-status");
  await withButtonSaving(btn, async () => {
    const checked = $('input[name="default-exit"]:checked');
    const defaultExit = (checked && checked.value) || routingSettings.default_exit || fallbackExitId();
    const body = {
      default_exit: defaultExit,
      exit_colors: routingSettings.exit_colors || {},
      domain_routes: routingSettings.domain_routes,
      ip_cidr_routes: routingSettings.ip_cidr_routes || [],
      custom_exits: routingSettings.custom_exits || [],
      fail_closed: routingSettings.fail_closed !== false,
    };
    if (st) st.textContent = t("common.applying");
    const data = await api("/api/routing/settings", { method: "PUT", body: JSON.stringify(body) });
    if (!data) return;
    if (st) st.textContent = (data.steps || []).join("; ") || t("common.saved");
    await loadRoutingSettings();
    loadStats();
    loadRouting({ resetOffset: true, refreshFacets: true, live: true });
  });
}
