// Per-client rate limit widget and modal. Classic globals.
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
