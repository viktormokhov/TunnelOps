// --- exit SSH provision (injected) ---
function removeCustomExitLocal(id) {
  routingSettings.custom_exits = (routingSettings.custom_exits || []).filter((row) => row.id !== id);
  if (routingSettings.default_exit === id) {
    const next = (routingSettings.custom_exits || [])[0];
    routingSettings.default_exit = next ? next.id : "";
  }
  routingSettings.domain_routes = (routingSettings.domain_routes || []).filter((row) => row.route !== id);
  routingSettings.ip_cidr_routes = (routingSettings.ip_cidr_routes || []).filter((row) => row.route !== id);
  if (typeof rebuildRoutingExitsFromState === "function") rebuildRoutingExitsFromState();
  if (typeof renderExitServersTable === "function") renderExitServersTable();
  if (typeof renderDefaultExitOptions === "function") renderDefaultExitOptions();
  if (typeof renderDomainRouteSelect === "function") renderDomainRouteSelect();
  if (typeof renderDomainRoutesTable === "function") renderDomainRoutesTable();
  if (typeof renderIpCidrExitOptions === "function") renderIpCidrExitOptions();
  if (typeof renderIpCidrRoutesTable === "function") renderIpCidrRoutesTable();
}
const EXIT_JOB_STEP_MARK = { done: "✓", running: "…", error: "✗", pending: "·" };
const EXIT_ADVICE_CAT = {
  ssh: "SSH",
  firewall: "Firewall",
  ids: "IDS",
  updates: "Updates",
  docker: "Docker",
  network: "Network",
  kernel: "Kernel",
  audit: "Audit",
  general: "Misc",
};
const EXIT_ADVICE_PRI = { high: t("priority.high"), medium: t("priority.medium"), low: t("priority.low") };
let exitJobPollTimer = null;

function syncExitProtocolOptions() {
  const sel = $("#exit-add-protocol");
  if (!sel) return;
  // Exit protocols are independent of Settings → client plugins.
  const opts = [
    { value: "awg", label: "AmneziaWG" },
    { value: "wireguard", label: "WireGuard" },
    { value: "vless-reality", label: "VLESS + Reality" },
  ];
  const cur = sel.value;
  sel.disabled = false;
  sel.innerHTML = opts.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");
  if (opts.some((o) => o.value === cur)) sel.value = cur;
  else sel.value = opts[0].value;
  syncExitRealityFields();
}

function syncExitRealityFields() {
  const protocol = ($("#exit-add-protocol")?.value || "awg");
  const isVless = protocol === "vless-reality";
  $("#exit-add-reality-wrap")?.classList.toggle("hidden", !isVless);
  const meta = $("#exit-add-modal-meta");
  if (meta) {
    meta.textContent = isVless
      ? t("exit.os_vless")
      : t("exit.os_both");
  }
  if (!isVless) return;
  const preset = $("#exit-add-reality-preset")?.value || "www.cloudflare.com";
  const sniInput = $("#exit-add-reality-sni");
  const custom = preset === "custom";
  if (sniInput && !custom) sniInput.value = preset;
  $("#exit-add-reality-sni-wrap")?.classList.toggle("is-custom", custom);
  if (sniInput) sniInput.readOnly = !custom;
}

function openExitAddModal() {
  syncExitProtocolOptions();
  const err = $("#exit-add-error");
  if (err) { err.textContent = ""; err.classList.add("hidden"); }
  syncExitAuthFields();
  syncExitDdnsFields();
  syncExitRealityFields();
  $("#exit-add-modal")?.classList.remove("hidden");
  $("#exit-add-id")?.focus();
}
function closeExitAddModal() {
  $("#exit-add-modal")?.classList.add("hidden");
}
function syncExitAuthFields() {
  const mode = $("#exit-add-auth-mode")?.value || "key";
  $("#exit-add-key-wrap")?.classList.toggle("hidden", mode !== "key");
  $("#exit-add-pass-wrap")?.classList.toggle("hidden", mode !== "password");
}
function syncExitDdnsFields() {
  const on = !!$("#exit-add-ddns")?.checked;
  $("#exit-add-ddns-wrap")?.classList.toggle("hidden", !on);
  const provider = $("#exit-add-ddns-provider")?.value || "duckdns";
  $("#exit-add-ddns-token-wrap")?.classList.toggle("hidden", !on || provider !== "duckdns");
}

function openExitJobModal() {
  const m = document.getElementById("exit-job-modal");
  if (m) m.classList.remove("hidden");
}
function closeExitJobModal() {
  const m = document.getElementById("exit-job-modal");
  if (m) m.classList.add("hidden");
}

function resetExitJobAdvice() {
  const advice = document.getElementById("exit-job-advice");
  const card = document.querySelector("#exit-job-modal .exit-job-card");
  const wrap = document.getElementById("exit-job-log-wrap");
  if (advice) advice.classList.add("hidden");
  if (card) card.classList.remove("has-advice");
  const summary = document.getElementById("exit-job-advice-summary");
  const list = document.getElementById("exit-job-advice-list");
  const chips = document.getElementById("exit-job-advice-chips");
  const meta = document.getElementById("exit-job-advice-meta");
  if (summary) summary.textContent = "";
  if (list) list.innerHTML = "";
  if (chips) chips.innerHTML = "";
  if (meta) meta.textContent = "";
  if (wrap) wrap.open = true;
}

function localizeJobError(msg) {
  const raw = String(msg || "");
  if (raw === "interrupted (admin restarted)" || raw === "прервано (админка перезапущена)") return t("apply.interrupted_error");
  if (raw === "FAIL (interrupted — admin restarted)" || raw === "FAIL (прервано — админка перезапущена)") return t("apply.interrupted_line");
  return raw;
}

function renderExitJob(job) {
  const panel = $("#exit-job-modal");
  if (!panel) return;
  openExitJobModal();
  const title = $("#exit-job-title");
  if (title) title.textContent = job.type === "delete" ? `${t("exit.job_delete")}${job.exit_id || ""}` : `${t("exit.job_install")}${job.exit_id || ""}`;
  const st = document.getElementById("exit-job-status");
  if (st) st.textContent = job.status === "done" ? t("common.done") : job.status === "error" ? t("common.error") : t("common.in_progress");
  const steps = $("#exit-job-steps");
  if (steps) {
    steps.innerHTML = (job.steps || []).map((s) => {
      const mark = EXIT_JOB_STEP_MARK[s.status] || "·";
      const detail = s.detail ? ` — ${escHtml(s.detail)}` : "";
      return `<li data-status="${escHtml(s.status)}">${mark} ${escHtml(s.label || s.id)}${detail}</li>`;
    }).join("");
  }
  const lines = [...(job.log_tail || [])];
  if (job.status === "error" && job.error) lines.push(`ERROR: ${localizeJobError(job.error)}`);
  const log = $("#exit-job-log");
  if (log) { log.textContent = lines.join("\n"); log.scrollTop = log.scrollHeight; }
  const logWrap = document.getElementById("exit-job-log-wrap");
  if (logWrap && (job.status === "done" || job.status === "error")) logWrap.open = false;

  const advice = $("#exit-job-advice");
  const summary = $("#exit-job-advice-summary");
  const list = $("#exit-job-advice-list");
  const chips = $("#exit-job-advice-chips");
  const meta = $("#exit-job-advice-meta");
  const card = document.querySelector("#exit-job-modal .exit-job-card");
  const rec = job.recommendations || null;
  const items = (rec && Array.isArray(rec.items)) ? rec.items : [];
  const digest = (rec && Array.isArray(rec.facts_digest)) ? rec.facts_digest : [];
  if (advice && summary && list) {
    if (items.length || (rec && rec.summary)) {
      advice.classList.remove("hidden");
      if (card) card.classList.add("has-advice");
      summary.textContent = rec.summary || "";
      if (meta) {
        const src = rec.source === "llm" ? "LLM" : "fallback";
        const warn = rec.warning ? ` · ${rec.warning}` : "";
        meta.textContent = `${items.length}${t("exit.items_mid")}${src}${warn}`;
      }
      if (chips) {
        chips.innerHTML = digest.map((c) =>
          `<span class="exit-job-chip" data-key="${escHtml(c.key || "")}"><b>${escHtml(c.key || "")}</b> ${escHtml(c.value || "")}</span>`
        ).join("");
      }
      const order = { high: 0, medium: 1, low: 2 };
      const sorted = [...items].sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9));
      list.innerHTML = sorted.map((it) => {
        const pri = escHtml(it.priority || "medium");
        const cat = escHtml(EXIT_ADVICE_CAT[it.category] || it.category || "Misc");
        const priLabel = escHtml(EXIT_ADVICE_PRI[it.priority] || it.priority || t("priority.medium"));
        return `<li data-priority="${pri}">
          <div class="exit-job-advice-row">
            <span class="exit-job-pri" data-priority="${pri}">${priLabel}</span>
            <span class="exit-job-cat">${cat}</span>
          </div>
          <strong>${escHtml(it.title || "")}</strong>
          <span>${escHtml(it.detail || "")}</span>
        </li>`;
      }).join("");
    } else {
      resetExitJobAdvice();
    }
  }
}
const EXIT_JOB_POLL_MAX_ERRORS = 5;
async function pollExitJob(jobId, failures = 0) {
  clearTimeout(exitJobPollTimer);
  let job;
  try { job = await api(`/api/exits/jobs/${jobId}`); }
  catch (err) {
    if (failures + 1 < EXIT_JOB_POLL_MAX_ERRORS) {
      exitJobPollTimer = setTimeout(() => pollExitJob(jobId, failures + 1), 1000);
      return;
    }
    if (typeof showError === "function") showError(String(err.message || err));
    return;
  }
  if (!job) return;
  renderExitJob(job);
  if (job.status === "pending" || job.status === "running") {
    exitJobPollTimer = setTimeout(() => pollExitJob(jobId, 0), 1000);
  } else if (job.status === "done") {
    if (typeof loadRoutingSettings === "function") await loadRoutingSettings();
  } else if (job.error) {
    if (typeof showError === "function") showError(localizeJobError(job.error));
    if (typeof loadRoutingSettings === "function") await loadRoutingSettings();
    if (job.type === "delete" && /secrets missing/.test(job.error)
        && confirm(t("exit.delete_manual_confirm"))) {
      removeCustomExitLocal(job.exit_id);
    }
  }
}
async function startExitProvision() {
  const err = $("#exit-add-error");
  const id = ($("#exit-add-id")?.value || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const auth = $("#exit-add-auth-mode")?.value || "key";
  if (!id || !($("#exit-add-ssh-host")?.value || "").trim()) {
    const msg = t("exit.need_id_host");
    if (err) { err.textContent = msg; err.classList.remove("hidden"); }
    else if (typeof showError === "function") showError(msg);
    return;
  }
  let listenPort = Number($("#exit-add-listen-port")?.value || 0);
  if (!listenPort) listenPort = null;
  const protocol = ($("#exit-add-protocol")?.value || "awg");
  const allowed = new Set(["awg", "wireguard", "vless-reality"]);
  if (!allowed.has(protocol)) {
    const msg = t("proto.unavailable");
    if (err) { err.textContent = msg; err.classList.remove("hidden"); }
    else if (typeof showError === "function") showError(msg);
    return;
  }
  const transport = (protocol === "vless-reality") ? "tcp" : "udp";
  const body = {
    id,
    label: ($("#exit-add-label")?.value || "").trim() || id,
    os: $("#exit-add-os")?.value || "ubuntu",
    protocol,
    transport,
    ssh_host: ($("#exit-add-ssh-host")?.value || "").trim(),
    ssh_port: Number($("#exit-add-ssh-port")?.value || 22),
    ssh_user: ($("#exit-add-ssh-user")?.value || "root").trim() || "root",
    auth_mode: auth,
    listen_port: listenPort,
    color: ($("#exit-add-color")?.value || "#38bdf8"),
  };
  if (protocol === "vless-reality") {
    const preset = ($("#exit-add-reality-preset")?.value || "www.cloudflare.com");
    let serverName = ($("#exit-add-reality-sni")?.value || "").trim();
    if (!serverName || (preset !== "custom" && !serverName)) {
      serverName = preset === "custom" ? "www.cloudflare.com" : preset;
    }
    if (preset !== "custom") serverName = preset;
    if (!serverName) serverName = "www.cloudflare.com";
    body.server_name = serverName;
    const dest = ($("#exit-add-reality-dest")?.value || "").trim();
    if (dest) body.dest = dest;
  }
  if (auth === "key") body.ssh_private_key = $("#exit-add-ssh-key")?.value || "";
  else body.ssh_password = $("#exit-add-ssh-password")?.value || "";
  body.ddns = !!$("#exit-add-ddns")?.checked;
  if (body.ddns) {
    body.ddns_hostname = ($("#exit-add-ddns-host")?.value || "").trim();
    body.ddns_provider = $("#exit-add-ddns-provider")?.value || "duckdns";
    if (body.ddns_provider === "duckdns") {
      body.ddns_token = $("#exit-add-ddns-token")?.value || "";
      if (!body.ddns_hostname || !body.ddns_token) {
        const msg = t("exit.need_duckdns");
        if (err) { err.textContent = msg; err.classList.remove("hidden"); }
        else if (typeof showError === "function") showError(msg);
        return;
      }
    } else if (!body.ddns_hostname) {
      const msg = t("exit.need_ddns_host");
      if (err) { err.textContent = msg; err.classList.remove("hidden"); }
      else if (typeof showError === "function") showError(msg);
      return;
    }
  }

  const btn = $("#exit-provision-btn");
  if (btn) btn.disabled = true;
  try {
    const res = await api("/api/exits/provision", { method: "POST", body: JSON.stringify(body) });
    closeExitAddModal();
    openExitJobModal();
    const title = document.getElementById("exit-job-title");
    if (title) title.textContent = `${t("exit.job_install")}${id}`;
    const st0 = document.getElementById("exit-job-status");
    if (st0) st0.textContent = t("common.in_progress");
    const steps = document.getElementById("exit-job-steps");
    if (steps) steps.innerHTML = "";
    const log = document.getElementById("exit-job-log");
    if (log) log.textContent = t("common.starting");
    resetExitJobAdvice();
    await pollExitJob(res.job_id);
  } catch (e) {
    const msg = String(e.message || e);
    if (err) { err.textContent = msg; err.classList.remove("hidden"); }
    else if (typeof showError === "function") showError(msg);
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function startExitDelete(id) {
  if (!id) return;
  if (!confirm(`${t("exit.delete_prefix")}${id}${t("exit.delete_suffix")}`)) return;
  try {
    const res = await api(`/api/exits/${encodeURIComponent(id)}/delete`, { method: "POST", body: "{}" });
    openExitJobModal();
    const title = document.getElementById("exit-job-title");
    if (title) title.textContent = `${t("exit.job_delete")}${id}`;
    const st0 = document.getElementById("exit-job-status");
    if (st0) st0.textContent = t("common.in_progress");
    const steps = document.getElementById("exit-job-steps");
    if (steps) steps.innerHTML = "";
    const log = document.getElementById("exit-job-log");
    if (log) log.textContent = t("common.starting");
    resetExitJobAdvice();
    await pollExitJob(res.job_id);
  } catch (e) {
    if (typeof showError === "function") showError(String(e.message || e));
  }
}

$("#exit-add-open")?.addEventListener("click", () => openExitAddModal());
$("#exit-provision-btn")?.addEventListener("click", () => startExitProvision());
$("#exit-add-auth-mode")?.addEventListener("change", () => syncExitAuthFields());
$("#exit-add-protocol")?.addEventListener("change", () => syncExitRealityFields());
$("#exit-add-reality-preset")?.addEventListener("change", () => syncExitRealityFields());
$("#exit-add-ddns")?.addEventListener("change", () => syncExitDdnsFields());
$("#exit-add-ddns-provider")?.addEventListener("change", () => syncExitDdnsFields());
$$("[data-close-exit-add]").forEach((el) => el.addEventListener("click", () => closeExitAddModal()));
$$("[data-close-exit-job]").forEach((el) => el.addEventListener("click", () => closeExitJobModal()));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#exit-add-modal") && !$("#exit-add-modal").classList.contains("hidden")) {
    closeExitAddModal();
    return;
  }
  if ($("#exit-job-modal") && !$("#exit-job-modal").classList.contains("hidden")) {
    const st = (document.getElementById("exit-job-status")?.textContent || "");
    if (st === t("common.in_progress")) return;
    closeExitJobModal();
  }
});

(function patchExitDeleteButtons(){
  const orig = window.renderExitServersTable;
  if (typeof orig !== 'function') return;
  window.renderExitServersTable = function(){
    orig.apply(this, arguments);
    document.querySelectorAll('.remove-custom-exit').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopImmediatePropagation();
        const id = btn.dataset.id || btn.dataset.exitDelete;
        if (typeof startExitDelete === 'function') startExitDelete(id);
      }, true);
    });
  };
})();

function syncExitColorSwatches() {
  const input = $("#exit-add-color");
  const val = (input?.value || "#38bdf8").toLowerCase();
  document.querySelectorAll("#exit-add-color-swatches .exit-swatch").forEach((btn) => {
    btn.classList.toggle("is-active", (btn.dataset.color || "").toLowerCase() === val);
  });
}
$("#exit-add-color-swatches")?.addEventListener("click", (e) => {
  const btn = e.target.closest(".exit-swatch");
  if (!btn) return;
  const input = $("#exit-add-color");
  if (input) input.value = btn.dataset.color || "#38bdf8";
  syncExitColorSwatches();
});
$("#exit-add-color")?.addEventListener("input", () => syncExitColorSwatches());
const _openExitAddModalOrig = openExitAddModal;
openExitAddModal = function() { _openExitAddModalOrig(); syncExitColorSwatches(); };
