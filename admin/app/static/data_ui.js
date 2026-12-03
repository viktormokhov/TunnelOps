// Split from app.js monolith — classic globals, load order matters.
async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  if (r.status === 401) { location.href = "/login"; return null; }
  if (!r.ok) {
    const text = await r.text();
    let msg = text || `HTTP ${r.status}`;
    try {
      const j = JSON.parse(text);
      if (typeof j.detail === "string") msg = j.detail;
      else if (Array.isArray(j.detail)) {
        msg = j.detail.map((d) => d.msg || JSON.stringify(d)).join("; ");
      } else if (typeof j.message === "string") msg = j.message;
    } catch {
      /* keep raw text */
    }
    throw new Error(msg);
  }
  return r.json();
}

function localizeApplyRest(rest) {
  const text = String(rest || "").trim();
  const box = text.match(/^(?:skip|пропуск) \((?:нет контейнера|no container) (.+)\)$/i);
  if (box) return t("apply.skip_container", { name: box[1] });
  if (/^(?:skip \(пусто\)|skip \(empty\)|пропуск \(пусто\))$/i.test(text)) return t("apply.skip_empty");
  if (/^(?:cached|из кэша)$/i.test(text)) return t("apply.cached");
  if (/^OK$/i.test(text)) return "OK";
  return text;
}

function formatApplySteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return "";
  const lines = [];
  for (const raw of steps) {
    const step = String(raw || "").trim();
    if (!step) continue;

    let m = step.match(/^geo-blocked\.srs\s*\((\d+)\s*(?:дом\.|dom\.)\):\s*(.+)$/i);
    if (m) {
      lines.push(t("apply.geo_line", { n: m[1], rest: localizeApplyRest(m[2]) }));
      continue;
    }

    m = step.match(/^(.+): FAIL \((?:нет|no) (.+) (?:на хосте — запустите|on the host — run) compose-bootstrap\.sh\)$/);
    if (m) {
      lines.push(t("apply.host_fail", { script: m[1], path: m[2] }));
      continue;
    }
    if (step === "FAIL (interrupted — admin restarted)" || step === "FAIL (прервано — админка перезапущена)") {
      lines.push(t("apply.interrupted_line"));
      continue;
    }
    if (step === "interrupted (admin restarted)" || step === "прервано (админка перезапущена)") {
      lines.push(t("apply.interrupted_error"));
      continue;
    }

    if (step.startsWith("exits:")) {
      const parts = {};
      for (const chunk of step.split("·").map((s) => s.trim())) {
        const idx = chunk.indexOf(":");
        if (idx < 0) continue;
        parts[chunk.slice(0, idx).trim().toLowerCase()] = chunk.slice(idx + 1).trim();
      }
      const bits = [];
      if (parts.exits) bits.push(t("apply.nodes", { n: parts.exits }));
      if (parts.unhealthy && parts.unhealthy !== "none") bits.push(t("apply.unhealthy", { n: parts.unhealthy }));
      if (parts.disabled && parts.disabled !== "0") bits.push(t("apply.clients_off", { n: parts.disabled }));
      if (parts["traffic blocks"] && parts["traffic blocks"] !== "0") bits.push(t("apply.traffic_blocks", { n: parts["traffic blocks"] }));
      if (parts["site blocks"] && parts["site blocks"] !== "0") bits.push(t("apply.site_blocks", { n: parts["site blocks"] }));
      if (parts["client exits"] && parts["client exits"] !== "0") bits.push(t("apply.client_exits", { n: parts["client exits"] }));
      if (parts["rate limits"] && parts["rate limits"] !== "0") bits.push(t("apply.rate_limits", { n: parts["rate limits"] }));
      lines.push(bits.length ? bits.join(" · ") : step);
      continue;
    }

    m = step.match(/^(?:sing-box check|Проверка конфига):\s*(.+)$/i);
    if (m) { lines.push(t("apply.check", { rest: m[1] })); continue; }
    m = step.match(/^(?:reload sing-box|Перезагрузка):\s*(.+)$/i);
    if (m) { lines.push(t("apply.reload", { rest: m[1] })); continue; }
    m = step.match(/^(?:enter routing|Маршрутизация):\s*(.+)$/i);
    if (m) { lines.push(t("apply.routing", { rest: m[1] })); continue; }
    if (/^clash connections:/i.test(step) || step === t("apply.clash_text")) {
      lines.push(t("apply.clash_reset"));
      continue;
    }
    if (/^iptables disabled:\s*cached$/i.test(step) || step === t("apply.iptables_cached_text")) {
      lines.push(t("apply.iptables_cached"));
      continue;
    }
    if (/^traffic-rates:\s*cached$/i.test(step) || step === t("apply.rates_cached_text")) {
      lines.push(t("apply.rates_cached"));
      continue;
    }
    m = step.match(/^iptables disabled:\s*(.+)$/i);
    if (m) { lines.push(t("apply.iptables", { rest: localizeApplyRest(m[1]) })); continue; }
    m = step.match(/^traffic-rates:\s*(.+)$/i);
    if (m) { lines.push(t("apply.rates", { rest: localizeApplyRest(m[1]) })); continue; }
    m = step.match(/^access-policy:\s*(.+)$/i);
    if (m) { lines.push(t("apply.access", { rest: localizeApplyRest(m[1]) })); continue; }

    lines.push(step);
  }
  return lines.join("\n");
}
function setPanelStatus(panel, msg, { ok } = {}) {
  const el = $(`.panel-status[data-panel="${panel}"]`);
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("is-ok", ok === true);
  el.classList.toggle("is-err", ok === false);
  el.classList.toggle("is-warn", ok == null && !!msg);
}

function setButtonSaving(button, saving) {
  if (!button) return;
  button.disabled = saving;
  button.classList.toggle("is-saving", saving);
  button.setAttribute("aria-busy", saving ? "true" : "false");
  if (saving) button.dataset.busy = "1";
  else delete button.dataset.busy;
}

async function withButtonSaving(button, fn) {
  if (button?.dataset?.busy === "1") return;
  setButtonSaving(button, true);
  try {
    return await fn();
  } finally {
    setButtonSaving(button, false);
  }
}

function isVlessPolicyKey(key) {
  return /^c_[0-9a-f]{12}$/.test(String(key || ""));
}

function syncClientStateFromSettings() {
  clientBlocksState.clear();
  clientSiteBlocksState.clear();
  clientExitsState.clear();
  clientRateLimitsState.clear();
  clientEnabledState.clear();
  window.clientRoutesState = new Map();
  for (const row of clientsSettings.clients || []) {
    const isVless = row.tunnel_type === "vless";
    const key = isVless ? row.client_id : row.vpn_ip;
    if (!key) continue;
    clientBlocksState.set(key, new Set(row.blocked_protocols || []));
    if (!isVless) {
      clientRateLimitsState.set(key, {
        download_mbit: row.rate_limit_download ?? "",
        upload_mbit: row.rate_limit_upload ?? "",
      });
    }
    clientSiteBlocksState.set(key, [...(row.blocked_sites || [])]);
    clientExitsState.set(key, row.client_exit || "");
    if (Array.isArray(row.client_routes)) {
      window.clientRoutesState.set(key, row.client_routes);
    }
    clientEnabledState.set(key, row.enabled !== false);
  }
  for (const block of clientsSettings.blocks || []) {
    if (block.vpn_ip) {
      clientBlocksState.set(block.vpn_ip, new Set(block.protocols || []));
    }
  }
  for (const block of clientsSettings.site_blocks || []) {
    if (block.vpn_ip) {
      clientSiteBlocksState.set(block.vpn_ip, [...(block.domains || [])]);
    }
  }
  clientAllTrafficState.clear();
  for (const ex of clientsSettings.client_exits || []) {
    if (!ex.vpn_ip) continue;
    clientExitsState.set(ex.vpn_ip, ex.exit || "");
    if (ex.all_traffic) clientAllTrafficState.add(ex.vpn_ip);
  }
  for (const row of clientsSettings.clients || []) {
    if (row.vpn_ip && row.client_exit_all_traffic) clientAllTrafficState.add(row.vpn_ip);
    if (row.tunnel_type === "vless" && row.client_id && row.client_exit_all_traffic) {
      clientAllTrafficState.add(row.client_id);
    }
  }
  for (const row of clientsSettings.client_routes || []) {
    if (!row.vpn_ip || isVlessPolicyKey(row.vpn_ip)) continue;
    const list = window.clientRoutesState.get(row.vpn_ip) || [];
    list.push(row);
    window.clientRoutesState.set(row.vpn_ip, list);
  }

  for (const lim of clientsSettings.rate_limits || []) {
    if (!lim.vpn_ip) continue;
    clientRateLimitsState.set(lim.vpn_ip, {
      download_mbit: lim.download_mbit ?? "",
      upload_mbit: lim.upload_mbit ?? "",
    });
  }
  for (const ip of clientsSettings.disabled || []) {
    if (ip) clientEnabledState.set(ip, false);
  }
}

async function loadStats() {
  if ($("#panel-overview")?.classList.contains("active")) {
    await loadDashboard();
  }
}

function routingQueryParams({ live = false, includeFacets = false } = {}) {
  const params = new URLSearchParams({
    date: $("#routing-date").value || todayIso(),
    offset: String(routingOffset),
    limit: "100",
  });
  if (live) params.set("live", "true");
  if (includeFacets) params.set("include_facets", "true");
  const q = $("#routing-search").value.trim();
  if (q) params.set("q", q);
  if (routingColFilters.client.size) params.set("clients", [...routingColFilters.client].join(","));
  if (routingColFilters.route.size) params.set("routes", [...routingColFilters.route].join(","));
  if (routingColFilters.type.size) params.set("types", [...routingColFilters.type].join(","));
  if (routingColFilters.source_real.size) {
    params.set("source_real", [...routingColFilters.source_real].join(","));
  } else if (routingColFilters.source_vpn.size) {
    params.set("source_real", [...routingColFilters.source_vpn].join(","));
  }
  return params;
}

async function loadRoutingFacets(date) {
  const day = date || $("#routing-date").value || todayIso();
  const data = await api(`/api/routing/facets?date=${encodeURIComponent(day)}&live=false`);
  if (!data || !data.facets) return;
  routingFacets = data.facets;
  routingFacetsDate = day;
  renderRoutingHead();
}


let geoDomainCache = null;
async function loadGeoDomainCache(force = false) {
  if (geoDomainCache && !force) return geoDomainCache;
  try {
    const data = await api("/api/lists/geo");
    geoDomainCache = new Set((data.items || []).map((x) => String(x).replace(/^\./, "").toLowerCase()));
  } catch (e) {
    geoDomainCache = new Set();
  }
  return geoDomainCache;
}
function normalizeJournalHost(raw) {
  const host = String(raw || "").trim().toLowerCase().replace(/^\./, "").split(":")[0];
  if (!host || host === "-" || host === "—") return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return "";
  if (!host.includes(".")) return "";
  return host;
}
/** Apex for geo list: soundcloud.com / www.soundcloud.com → .soundcloud.com */
function journalGeoApex(host) {
  const h = normalizeJournalHost(host);
  if (!h) return "";
  const parts = h.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  const multi = new Set(["co.uk", "com.au", "co.jp", "com.br", "co.nz", "com.tr", "co.kr", "com.ua", "net.ru", "org.ru"]);
  let apex = parts.slice(-2).join(".");
  if (parts.length >= 3) {
    const last2 = parts.slice(-2).join(".");
    if (multi.has(last2)) apex = parts.slice(-3).join(".");
  }
  return "." + apex;
}

function geoCacheHas(host, cache) {
  if (!host || !cache) return false;
  if (cache.has(host)) return true;
  for (const z of cache) {
    const zone = String(z).replace(/^\./, "");
    if (host === zone || host.endsWith("." + zone)) return true;
  }
  return false;
}
function renderJournalDnsCell(rawDns, route) {
  const host = normalizeJournalHost(rawDns);
  if (!host) return '<span class="muted">—</span>';
  const plain = `<span class="dns-name">${escHtml(host)}</span>`;
  // Add-to-geo only for Direct: already-tunneled traffic is not the "blocked from RF" case
  if (route !== "direct") return plain;
  if (/\.(ru|su|xn--p1ai)$/i.test(host)) return plain;
  const geo = journalGeoApex(host);
  if (/\.(ru|su|xn--p1ai)$/i.test(geo)) return plain;

  if (!geo) return plain;
  const title = `${t("common.add_sp")}${geo}${t("geo.to_blocks")}`;
  return `<button type="button" class="dns-name dns-geo-add" data-geo-host="${escHtml(geo)}" data-dns-label="${escHtml(host)}" title="${title}">${escHtml(host)}</button>`;
}
async function addJournalDnsToGeo(geoHost, btn) {
  const geo = journalGeoApex(geoHost) || (String(geoHost || "").startsWith(".") ? String(geoHost).toLowerCase() : "");
  if (!geo) return;
  const cache = await loadGeoDomainCache();
  if (geoCacheHas(geo, cache)) {
    if (btn) {
      btn.classList.add("in-geo");
      btn.title = t("geo.already_geo");
    }
    const hint = $("#routing-hint");
    if (hint) hint.textContent = `${t("geo.already_prefix")}${geo}`;
    return;
  }
  if (!confirm(`${t("common.add_sp")}${geo}${t("geo.apply_confirm_suffix")}`)) return;
  if (btn) btn.disabled = true;
  clearError();
  try {
    const res = await api("/api/geo/add", {
      method: "POST",
      body: JSON.stringify({ domain: geo, apply: true }),
    });
    await loadGeoDomainCache(true);
    if (btn) {
      btn.disabled = false;
      btn.classList.add("in-geo");
      btn.title = t("geo.already_geo");
    }
    const hint = $("#routing-hint");
    const msg = res?.already ? `${t("geo.already_prefix")}${geo}` : `${t("geo.added_prefix")}${geo}`;
    if (hint) hint.textContent = msg;
    if (typeof loadGeoList === "function" && $("#panel-geo")?.classList.contains("active")) {
      try { await loadGeoList(); } catch (_) {}
    }
  } catch (err) {
    if (btn) btn.disabled = false;
    showError(String(err?.message || err));
  }
}
document.addEventListener("click", (ev) => {
  const btn = ev.target.closest?.("button.dns-geo-add[data-geo-host]");
  if (!btn) return;
  ev.preventDefault();
  const host = btn.getAttribute("data-geo-host");
  if (host) addJournalDnsToGeo(host, btn);
});

async function loadRouting(opts = {}) {
  const resetOffset = opts.resetOffset === true;
  const refreshFacets = opts.refreshFacets === true;
  const live = effectiveRoutingLive(opts);
  if (resetOffset) routingOffset = 0;

  const date = $("#routing-date").value || todayIso();
  const needFacets = refreshFacets || routingFacetsDate !== date || !routingFacets.client.length;
  const params = routingQueryParams({ live: needFacets ? true : live, includeFacets: needFacets });
  const data = await api(`/api/routing?${params}`);
  if (!data) return;

  if (data.facets) {
    const facetsChanged = JSON.stringify(routingFacets) !== JSON.stringify(data.facets);
    routingFacets = data.facets;
    routingFacetsDate = date;
    if (facetsChanged || needFacets) renderRoutingHead();
  } else if (needFacets) {
    await loadRoutingFacets(date);
  }

  const hint = $("#routing-hint");
  if (data.error) {
    hint.textContent = t("logs.error_prefix") + data.error;
  } else if (!data.total) {
    hint.textContent = data.hint || `${t("common.no_entries_for")}${data.date}.`;
  } else {
    const from = data.offset + 1;
    const to = data.offset + data.events.length;
    hint.textContent = `${t("common.date_prefix")}${data.date}${t("common.total_mid")}${data.total.toLocaleString(uiLocale())}${t("common.shown_mid")}${from}–${to}`;
  }

  const tbody = $("#routing-body");
  if (!data.events.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted">—</td></tr>';
  } else {
    tbody.innerHTML = data.events.map((e) => {
      const badge = renderRouteBadge(e.route);
      const dns = renderJournalDnsCell(e.dns || e.sniffed || "", e.route);
      const clientName = e.source_name
        ? `<span class="client-name">${escHtml(e.source_name)}</span>`
        : '<span class="muted">—</span>';
      const vpnIp = (e.source_vpn || "").trim();
      const realIp = (e.source_real || "").trim();
      let clientIp = '<span class="muted">—</span>';
      if (realIp) {
        const tip = vpnIp && vpnIp !== realIp ? ` title="VPN: ${escHtml(vpnIp)}"` : "";
        clientIp = `<code class="source-ip"${tip}>${escHtml(realIp)}</code>`;
        if (vpnIp && vpnIp !== realIp) {
          clientIp += `<div class="source-real-sub">${escHtml(vpnIp)}</div>`;
        }
      } else if (vpnIp) {
        clientIp = `<code class="source-vpn">${escHtml(vpnIp)}</code>`;
      }
      const traffic = e.traffic_type
        ? `<span class="traffic-type">${escHtml(e.traffic_type)}</span>`
        : '<span class="muted">—</span>';
      return `<tr>
        <td>${e.time}</td>
        <td>${clientName}</td>
        <td>${clientIp}</td>
        <td><code>${escHtml(e.destination)}</code></td>
        <td>${dns}</td>
        <td>${traffic}</td>
        <td>${badge}</td>
      </tr>`;
    }).join("");
  }

  const page = Math.floor(data.offset / data.limit) + 1;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  $("#routing-page-info").textContent = data.total ? `${t("common.page")}${page}${t("common.of")}${pages}` : t("common.no_data");
  $("#routing-prev").disabled = data.offset <= 0;
  $("#routing-next").disabled = data.offset + data.limit >= data.total;
  const geoCache = await loadGeoDomainCache();
  document.querySelectorAll("#routing-body button.dns-geo-add[data-geo-host]").forEach((btn) => {
    const host = btn.getAttribute("data-geo-host");
    if (geoCacheHas(host, geoCache)) {
      btn.classList.add("in-geo");
      btn.title = t("geo.already_geo");
    }
  });
}

function renderTrafficTables() {
  if (!trafficData) return;
  renderTrafficHeads();
  const period = trafficPeriod;
  const ifaceBody = $("#traffic-interfaces-body");
  let rows = trafficData.interfaces || [];
  if (trafficIfaceFilters.size) {
    rows = rows.filter((row) => trafficIfaceFilters.has(row.label || row.id));
  }
  if (!rows.length) {
    ifaceBody.innerHTML = t("s.cab96eb1bf");
  } else {
    ifaceBody.innerHTML = rows.map((row) => {
      const p = row.periods?.[period] || row.current || { rx: 0, tx: 0, total: 0 };
      return `<tr>
        <td><strong>${escHtml(row.label)}</strong> <code class="muted">${escHtml(row.id)}</code></td>
        <td class="num">${formatBytes(p.rx)}</td>
        <td class="num">${formatBytes(p.tx)}</td>
        <td class="num"><strong>${formatBytes(p.total)}</strong></td>
      </tr>`;
    }).join("");
  }

  const clientBody = $("#traffic-clients-body");
  let clients = trafficData.clients || [];
  if (trafficClientFilters.size) {
    clients = clients.filter((row) => trafficClientFilters.has(row.name || row.vpn_ip));
  }
  clients = sortTrafficClients(clients);
  if (!clients.length) {
    clientBody.innerHTML = t("s.0884056237");
  } else {
    clientBody.innerHTML = clients.map((row) => {
      const p = trafficClientPeriodStats(row);
      return `<tr>
        <td>${escHtml(row.name)}</td>
        <td><code>${escHtml(row.vpn_ip)}</code></td>
        <td class="num">${formatBytes(p.rx)}</td>
        <td class="num">${formatBytes(p.tx)}</td>
        <td class="num"><strong>${formatBytes(p.total)}</strong></td>
      </tr>`;
    }).join("");
  }

  const updated = trafficData.updated_at
    ? new Date(trafficData.updated_at).toLocaleString(uiLocale())
    : "—";
  $("#traffic-updated").textContent = `${t("common.updated")}${updated}${t("common.snapshots_mid")}${trafficData.snapshots_count || 0}`;
}

async function loadTraffic() {
  const data = await api("/api/traffic");
  if (!data) return;
  trafficData = data;
  renderTrafficTables();
  if ($("#panel-clients").classList.contains("active")) {
    renderClientsTable();
  }
}

function exitEndpointRaw(ex) {
  return (
    (ex && ex.tunnel_status && ex.tunnel_status.endpoint) ||
    (ex && ex.tunnel && ex.tunnel.endpoint) ||
    ""
  );
}

function exitEndpointHost(ex) {
  const s = String(exitEndpointRaw(ex) || "").trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]/);
    return m ? m[1] : s;
  }
  const idx = s.lastIndexOf(":");
  return idx > 0 ? s.slice(0, idx) : s;
}

function exitEndpointPort(ex) {
  const explicit = ex && (ex.listen_port || ex.port || (ex.tunnel && ex.tunnel.listen_port));
  if (explicit) return String(explicit);
  const s = String(exitEndpointRaw(ex) || "").trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]:(\d+)$/);
    return m ? m[2] : "—";
  }
  const idx = s.lastIndexOf(":");
  if (idx <= 0) return "—";
  const port = s.slice(idx + 1);
  return /^\d+$/.test(port) ? port : "—";
}

function exitTransport(ex) {
  const explicit = (ex && (ex.transport || ex.network || (ex.tunnel && ex.tunnel.transport))) || "";
  if (explicit) return String(explicit).toUpperCase();
  const proto = String((ex && ex.protocol) || "awg").toLowerCase();
  if (proto === "vless-reality" || proto === "vless" || proto === "hysteria2" || proto === "tuic") return "TCP";
  return "UDP";
}

function renderExitServersTable() {
  const tbody = $("#exit-servers-body");
  const exits = routingSettings.exits || [];
  if (!exits.length) {
    tbody.innerHTML = t("s.87eb2d722b");
    return;
  }
  const def = routingSettings.default_exit || (exits[0] && exits[0].id) || "";
  tbody.innerHTML = exits.map((ex) => {
    const canDelete = true;
    const action = canDelete
      ? `<button type="button" class="geo-domain-remove remove-custom-exit" data-id="${escHtml(ex.id)}${t("s.edab4d75bb")}`
      : `<span class="exit-row-remove-spacer" aria-hidden="true"></span>`;
    const tunnelCell = tunnelStatusBadge(ex.tunnel_status);
    const color = exitColor(ex.id) || ex.color || "#94a3b8";
    const isDef = ex.id === def;
    const proto = String(ex.protocol || "awg").toLowerCase();
    const protoLabel = ({
      awg: "AWG",
      "amneziawg": "AWG",
      "vless-reality": "VLESS",
      hysteria2: "Hysteria2",
      tuic: "TUIC",
      ss2022: "SS2022",
      wireguard: "WG",
    })[proto] || proto.toUpperCase();
    return `<tr class="exit-row${isDef ? " is-default-exit" : ""}" style="--exit-color:${escHtml(color)}">
      <td><code>${escHtml(ex.id)}</code></td>
      <td>${escHtml(ex.label)}</td>
      <td class="exit-col-type"><span class="exit-proto-badge" data-proto="${escHtml(proto)}">${escHtml(protoLabel)}</span></td>
      <td class="exit-col-ip"><code>${escHtml(exitEndpointHost(ex))}</code></td>
      <td class="exit-col-port"><code>${escHtml(exitEndpointPort(ex))}</code></td>
      <td class="exit-col-transport"><code>${escHtml(exitTransport(ex))}${t("s.e76f8dd9bc")}${escHtml(ex.id)}" ${isDef ? "checked" : ""}>
          <span class="exit-default-ui"></span>
        </label>
      </td>
      <td>${tunnelCell}${t("s.6ce4b6eacc")}${escHtml(color)}"><input type="color" class="exit-color-input" data-id="${escHtml(ex.id)}" value="${escHtml(color)}${t("s.837a465a15")}${escHtml(ex.label || ex.id)}"></label></td>
      <td class="exit-row-actions">${action}</td>
    </tr>`;
  }).join("");
  $$("input[name=default-exit]", tbody).forEach((input) => {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      routingSettings.default_exit = input.value;
      renderExitServersTable();
      if (typeof renderDomainRouteSelect === "function") renderDomainRouteSelect();
      if (typeof renderDomainRoutesTable === "function") renderDomainRoutesTable();
      if (typeof updateRouteLegend === "function") updateRouteLegend();
      if (typeof renderTrafficFlow === "function") renderTrafficFlow();
    });
  });
  $$(".exit-color-input", tbody).forEach((input) => {
    const applyColor = (refreshOthers) => {
      const id = input.dataset.id;
      if (!id) return;
      const value = input.value;
      routingSettings.exit_colors = routingSettings.exit_colors || {};
      routingSettings.exit_colors[id] = value;
      const custom = (routingSettings.custom_exits || []).find((r) => r.id === id);
      if (custom) custom.color = value;
      const row = (routingSettings.exits || []).find((r) => r.id === id);
      if (row) row.color = value;
      const tr = input.closest("tr.exit-row");
      if (tr) tr.style.setProperty("--exit-color", value);
      const swatch = input.closest(".exit-color-swatch-btn");
      if (swatch) swatch.style.setProperty("--sw", value);
      if (!refreshOthers) return;
      if (typeof renderDomainRouteSelect === "function") renderDomainRouteSelect();
      if (typeof renderDomainRoutesTable === "function") renderDomainRoutesTable();
      if (typeof renderIpCidrExitOptions === "function") renderIpCidrExitOptions(getIpCidrSelectedRoute());
      if (typeof renderIpCidrRoutesTable === "function") renderIpCidrRoutesTable();
      if (typeof updateRouteLegend === "function") updateRouteLegend();
      if (typeof renderTrafficFlow === "function") renderTrafficFlow();
    };
    input.addEventListener("input", () => applyColor(false));
    input.addEventListener("change", () => {
      applyColor(true);
      // Persist color so Logs badges match the exits table without a separate Save.
      if (typeof saveRoutingSettings === "function") {
        clearTimeout(input._colorSaveTimer);
        input._colorSaveTimer = setTimeout(() => {
          saveRoutingSettings({ status: $("#routing-status") }).catch(() => {});
        }, 350);
      }
    });
  });
  
$$(".remove-custom-exit", tbody).forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      // real delete wired by exit_provision_ui.js (capture); local fallback:
      if (typeof startExitDelete === "function") return;
      routingSettings.custom_exits = (routingSettings.custom_exits || []).filter((row) => row.id !== id);
      if (routingSettings.default_exit === id) {
        const next = (routingSettings.exits || []).find((e) => e.id !== id);
        routingSettings.default_exit = next ? next.id : (typeof fallbackExitId === "function" ? fallbackExitId() : "");
      }
      routingSettings.domain_routes = (routingSettings.domain_routes || []).filter((row) => row.route !== id);
      routingSettings.ip_cidr_routes = (routingSettings.ip_cidr_routes || []).filter((row) => row.route !== id);
      if (routingSettings.exit_colors) delete routingSettings.exit_colors[id];
      rebuildRoutingExitsFromState();
      renderExitServersTable();
      renderDomainRouteSelect();
      renderDomainRoutesTable();
      renderIpCidrExitOptions();
      renderIpCidrRoutesTable();
      updateRouteLegend();
    });
  });
}

function rebuildRoutingExitsFromState(tunnelByIface = null) {
  const custom = routingSettings.custom_exits || [];
  const prevById = Object.fromEntries(
    (routingSettings.exits || []).filter((ex) => ex && ex.id).map((ex) => [ex.id, ex])
  );
  const ifaceStatus = tunnelByIface || Object.fromEntries(
    (routingSettings.exits || [])
      .filter((ex) => ex.interface && ex.tunnel_status)
      .map((ex) => [ex.interface, ex.tunnel_status])
  );
  const builtinFromApi = (routingSettings.exits || []).filter((ex) => ex.builtin);
  const builtin = builtinFromApi.length ? builtinFromApi : BUILTIN_EXITS;
  routingSettings.exits = [
    ...builtin,
    ...custom.map((row) => ({ ...row, builtin: false })),
  ].map((ex) => {
    const prev = prevById[ex.id] || {};
    const proto = String(ex.protocol || prev.protocol || "awg").toLowerCase();
    const tunnel_status =
      proto === "vless-reality"
        ? (ex.tunnel_status || prev.tunnel_status || null)
        : (ex.interface
          ? (ifaceStatus[ex.interface] || ex.tunnel_status || prev.tunnel_status || null)
          : null);
    return {
      ...ex,
      protocol: ex.protocol || prev.protocol || "awg",
      tunnel_status,
    };
  });
  routingSettings.route_choices = [
    { id: "direct", label: "Direct", outbound: "direct" },
    ...routingSettings.exits.map((ex) => ({
      id: ex.id,
      label: ex.label,
      outbound: ex.outbound,
    })),
  ];
  updateRouteLegend();
  if (typeof syncExitGatedNav === "function") syncExitGatedNav();
}

function renderDefaultExitOptions() {
  /* global exit switch lives in exit servers table */
}

function getDomainSelectedRoute() {
  const checked = $('input[name="domain-route-exit"]:checked');
  return (checked && checked.value) || (routingSettings.default_exit || fallbackExitId());
}

function renderDomainRouteSelect(selectedRoute) {
  const box = $("#domain-route-exit-options");
  if (!box) return;
  const choices = routingSettings.route_choices || [];
  const selected = selectedRoute || getDomainSelectedRoute() || routingSettings.default_exit || fallbackExitId();
  if (!choices.length) {
    box.innerHTML = t("exits.none");
    return;
  }
  box.innerHTML = choices.map((c) => {
    const cls = routeBadgeClass(c.id);
    const checked = c.id === selected ? "checked" : "";
    const color = exitColor(c.id);
    const wrapStyle = color ? ` style="--exit-color:${escHtml(color)}"` : "";
    return `<label class="domain-exit-option ${cls}"${wrapStyle}>
      <input type="radio" name="domain-route-exit" value="${escHtml(c.id)}" ${checked}>
      <span class="domain-exit-option-body"><span class="domain-exit-label">${escHtml(c.label)}</span></span>
    </label>`;
  }).join("");
}

function renderIpCidrExitOptions(selectedRoute = fallbackExitId()) {
  const box = $("#ip-cidr-exit-options");
  if (!box) return;
  const choices = routingSettings.route_choices || [];
  box.innerHTML = choices.map((c) => {
    const cls = routeBadgeClass(c.id);
    const checked = c.id === selectedRoute ? "checked" : "";
    const color = exitColor(c.id);
    const wrapStyle = color ? ` style="--exit-color:${escHtml(color)}"` : "";
    return `
      <label class="ip-cidr-exit-option ${cls}"${wrapStyle}>
        <input type="radio" name="ip-cidr-route-exit" value="${escHtml(c.id)}" ${checked}>
        <span class="ip-cidr-exit-option-body">
          <span class="ip-cidr-exit-label">${escHtml(c.label)}</span>
        </span>
      </label>
    `;
  }).join("");
}

function getIpCidrSelectedRoute() {
  const checked = $('input[name="ip-cidr-route-exit"]:checked');
  return (checked && checked.value) || routingSettings.default_exit || fallbackExitId();
}

function setIpCidrSelectedRoute(route) {
  const input = $(`input[name="ip-cidr-route-exit"][value="${route}"]`);
  if (input) input.checked = true;
  else renderIpCidrExitOptions(route || fallbackExitId());
}

function parseIpCidrInput(raw) {
  return [...new Set(
    String(raw || "")
      .split(/[\n,;]+/)
      .map((line) => line.trim())
      .filter(Boolean)
  )];
}

function resetIpCidrRouteForm() {
  ipCidrRouteEditIdx = null;
  $("#ip-cidr-route-name").value = "";
  $("#ip-cidr-route-cidrs").value = "";
  $("#ip-cidr-route-cancel").classList.add("hidden");
  $("#ip-cidr-route-add").textContent = t("common.add");
  setIpCidrSelectedRoute(routingSettings.default_exit || fallbackExitId());
}

function startEditIpCidrRoute(idx) {
  const row = routingSettings.ip_cidr_routes[idx];
  if (!row) return;
  ipCidrRouteEditIdx = idx;
  $("#ip-cidr-route-name").value = row.name || "";
  $("#ip-cidr-route-cidrs").value = (row.cidrs || []).join("\n");
  setIpCidrSelectedRoute(row.route || fallbackExitId());
  $("#ip-cidr-route-cancel").classList.remove("hidden");
  $("#ip-cidr-route-add").textContent = t("common.save");
  $("#ip-cidr-route-name").focus();
}

function renderIpCidrRoutesTable() {
  const tbody = $("#ip-cidr-routes-body");
  if (!tbody) return;
  const rows = routingSettings.ip_cidr_routes || [];
  if (!rows.length) {
    tbody.innerHTML = t("s.dd6b2ae8d5");
    return;
  }
  tbody.innerHTML = rows.map((row, idx) => {
    const preview = (row.cidrs || []).slice(0, 2).map((c) => `<code>${escHtml(c)}</code>`).join(", ");
    const more = (row.cidrs || []).length > 2 ? ` <span class="muted">+${row.cidrs.length - 2}</span>` : "";
    return `
      <tr>
        <td><span class="ip-cidr-rule-name">${escHtml(row.name || "—")}</span></td>
        <td class="ip-cidr-preview" title="${escHtml((row.cidrs || []).join("\n"))}">${preview}${more}</td>
        <td>${renderRouteBadge(row.route)}</td>
        <td class="ip-cidr-actions">
          <button type="button" class="edit-ip-cidr-route" data-idx="${idx}${t("s.9c708df09c")}${idx}${t("s.016c3ee900")}`;
  }).join("");
  $$(".edit-ip-cidr-route", tbody).forEach((btn) => {
    btn.addEventListener("click", () => startEditIpCidrRoute(Number(btn.dataset.idx)));
  });
  $$(".remove-ip-cidr-route", tbody).forEach((btn) => {
    btn.addEventListener("click", () => {
      routingSettings.ip_cidr_routes.splice(Number(btn.dataset.idx), 1);
      if (ipCidrRouteEditIdx === Number(btn.dataset.idx)) resetIpCidrRouteForm();
      else if (ipCidrRouteEditIdx != null && ipCidrRouteEditIdx > Number(btn.dataset.idx)) {
        ipCidrRouteEditIdx -= 1;
      }
      renderIpCidrRoutesTable();
    });
  });
}

function domainRoutesFiltered() {
  const q = ($("#domain-search")?.value || "").trim().toLowerCase();
  const rows = routingSettings.domain_routes || [];
  if (!q) return rows.map((row, idx) => ({ row, idx }));
  return rows
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => {
      const label = `${row.domain} ${routeLabel(row.route)}`.toLowerCase();
      return label.includes(q);
    });
}

function renderDomainRoutesTable() {
  const list = $("#domain-route-list");
  const empty = $("#domain-empty");
  const count = $("#domain-count");
  if (!list) return;
  const rows = domainRoutesFiltered();
  if (count) count.textContent = String((routingSettings.domain_routes || []).length);
  if (!(routingSettings.domain_routes || []).length) {
    list.innerHTML = "";
    empty?.classList.remove("hidden");
    if (empty) empty.textContent = t("common.list_empty");
    return;
  }
  if (!rows.length) {
    list.innerHTML = "";
    empty?.classList.remove("hidden");
    if (empty) empty.textContent = t("common.nothing_found");
    return;
  }
  empty?.classList.add("hidden");
  list.innerHTML = rows.map(({ row, idx }) => `
    <li class="geo-domain-item domain-route-item">
      <div class="domain-route-item-main">
        <code class="domain-route-host">${escHtml(row.domain)}</code>
        ${renderRouteBadge(row.route)}
      </div>
      <button type="button" class="geo-domain-remove remove-domain-route" data-idx="${idx}${t("s.60868c2ec0")}${escHtml(row.domain)}${t("s.1af0737ac1")}`).join("");
  $$(".remove-domain-route", list).forEach((btn) => {
    btn.addEventListener("click", () => {
      routingSettings.domain_routes.splice(Number(btn.dataset.idx), 1);
      renderDomainRoutesTable();
    });
  });
}

function renderCountryCell(row) {
  const country = escHtml(row.country || "—");
  const url = (row.country_flag_url || "").trim();
  const code = (row.country_code || "").trim().toLowerCase();
  const imgUrl = url || (/^[a-z]{2}$/.test(code) ? `https://flagcdn.com/w20/${code}.png` : "");
  if (imgUrl) {
    return `<span class="country-cell"><img class="country-flag" src="${escHtml(imgUrl)}" alt="${country}" width="20" height="15" loading="lazy"> ${country}</span>`;
  }
  return country;
}
