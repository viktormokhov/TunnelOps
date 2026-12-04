// Client top-sites and destination modals, plus clear-stats. Classic globals.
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
