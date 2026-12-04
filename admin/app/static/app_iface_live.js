// Overview interface live bars. Classic globals.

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
