/* Settings → Protocols tile + modal (persist via /api/settings/protocols). */

let protocolsState = null;
let suggestedEndpointHost = "";
let protocolJobTimer = null;

/* Settings tile is client inbounds only — exit protocols live in Exits UI. */
const PROTOCOL_META = {
  amnezia: {
    title: "AmneziaWG 3.x",
    desc: t("clients.tab_awg"),
    inbound: true,
    transport: "udp",
  },
  wireguard: {
    title: "WireGuard",
    desc: t("clients.tab_wg"),
    inbound: true,
    transport: "udp",
  },
  vless_reality: {
    title: "VLESS + Reality",
    desc: t("clients.tab_vless"),
    inbound: true,
    transport: "tcp",
  },
};

async function loadProtocolsState() {
  if (typeof clientsSettings !== "undefined" && clientsSettings.protocols) {
    protocolsState = clientsSettings.protocols;
    if (clientsSettings.suggested_endpoint) {
      suggestedEndpointHost = String(clientsSettings.suggested_endpoint || "");
    }
  }
  const data = await api("/api/settings/protocols");
  if (data && data.protocols) protocolsState = data.protocols;
  if (data && data.suggested_endpoint) {
    suggestedEndpointHost = String(data.suggested_endpoint || "");
  }
  return protocolsState;
}

function protocolBadge(enabled) {
  return enabled
    ? t("proto.badge_on")
    : t("proto.badge_off");
}

function renderProtocolsList() {
  const root = $("#protocols-list");
  if (!root || !protocolsState) return;
  root.innerHTML = Object.keys(PROTOCOL_META)
    .map((id) => {
      const meta = PROTOCOL_META[id];
      const cfg = protocolsState[id] || {};
      const port = meta.inbound && cfg.listen_port ? ` · :${escHtml(String(cfg.listen_port))}` : "";
      return `<button type="button" class="protocol-row" data-protocol="${escHtml(id)}">
        <span class="protocol-row-main">
          <span class="protocol-row-title">${escHtml(meta.title)}</span>
          <span class="protocol-row-desc">${escHtml(meta.desc)}${port}</span>
        </span>
        ${protocolBadge(!!cfg.enabled)}
      </button>`;
    })
    .join("");
  root.querySelectorAll(".protocol-row").forEach((btn) => {
    btn.addEventListener("click", () => openProtocolModal(btn.dataset.protocol));
  });
}

function clearProtocolSteps() {
  const steps = $("#protocol-modal-steps");
  if (!steps) return;
  steps.innerHTML = "";
  steps.classList.add("hidden");
}

function stopProtocolJobPoll() {
  if (protocolJobTimer) {
    clearTimeout(protocolJobTimer);
    protocolJobTimer = null;
  }
}

function formatProtocolStepLine(line) {
  return String(line || "")
    .replace(/^apply-protocol-amnezia:\s*/i, "")
    .replace(/^apply-protocol-wireguard:\s*/i, "")
    .replace(/^apply-protocol-vless:\s*/i, "")
    .trim();
}

function renderProtocolSteps(lines, { failed = false, running = false } = {}) {
  const steps = $("#protocol-modal-steps");
  if (!steps) return;
  const items = (lines || []).map(formatProtocolStepLine).filter(Boolean);
  if (!items.length) {
    steps.classList.add("hidden");
    steps.innerHTML = "";
    return;
  }
  steps.classList.remove("hidden");
  steps.innerHTML = items
    .map((line, i) => {
      const bad = /FAIL|ERROR:/i.test(line);
      const shown = (typeof formatApplySteps === "function" ? formatApplySteps([line]) : "") || line;
      const last = i === items.length - 1;
      const cls = bad ? "is-err" : last && running ? "is-run" : "is-ok";
      return `<li class="protocol-apply-step ${cls}"><span class="protocol-apply-mark" aria-hidden="true"></span><span class="protocol-apply-text">${escHtml(shown)}</span></li>`;
    })
    .join("");
  // Keep latest line visible while docker build scrolls.
  steps.scrollTop = steps.scrollHeight;
}

function openProtocolModal(id) {
  stopProtocolJobPoll();
  const meta = PROTOCOL_META[id];
  const cfg = (protocolsState && protocolsState[id]) || {};
  const modal = $("#protocol-modal");
  const title = $("#protocol-modal-title");
  const fields = $("#protocol-modal-fields");
  const hint = $("#protocol-modal-hint");
  const idEl = $("#protocol-modal-id");
  if (!modal || !meta || !fields) return;
  idEl.value = id;
  title.textContent = meta.title;
  clearProtocolSteps();
  const awgOn = !!(protocolsState && protocolsState.amnezia && protocolsState.amnezia.enabled);
  const wgNeedsAwg = id === "wireguard" && !awgOn;
  const endpointVal = (cfg.endpoint_host || suggestedEndpointHost || "").trim();
  const transport = (meta.transport || "udp").toUpperCase();
  const defaultVlessPort = 8443;
  const disableBtn = cfg.enabled
    ? `<button type="button" class="ghost" id="protocol-disable-btn">${escHtml(t("proto.disable"))}</button>`
    : "";
  if (id === "vless_reality") {
    fields.innerHTML = `
      <label class="ui-field"><span class="ui-field-label">Listen port (${transport})</span>
        <input type="number" id="protocol-listen-port" min="1" max="65535" value="${escHtml(String(cfg.listen_port || defaultVlessPort))}" autocomplete="off"></label>
      <p class="hint">${escHtml(t("proto.port_must_be_free"))}</p>
      <label class="ui-field"><span class="ui-field-label">${escHtml(t("proto.endpoint_host"))}</span>
        <input type="text" id="protocol-endpoint-host" value="${escHtml(endpointVal)}" autocomplete="off"></label>
      <label class="ui-field"><span class="ui-field-label">SNI / server_name</span>
        <input type="text" id="protocol-server-name" value="${escHtml(cfg.server_name || "www.cloudflare.com")}" autocomplete="off"></label>
      <label class="ui-field"><span class="ui-field-label">Reality dest</span>
        <input type="text" id="protocol-dest" value="${escHtml(cfg.dest || "www.cloudflare.com:443")}" autocomplete="off"></label>
      ${disableBtn}`;
  } else {
    fields.innerHTML = `
      <label class="ui-field"><span class="ui-field-label">Listen port (${transport})</span>
        <input type="number" id="protocol-listen-port" min="1" max="65535" value="${escHtml(String(cfg.listen_port || ""))}${t("s.ea94e99a65")}${escHtml(endpointVal)}${t("s.eae0f27f9c")}${escHtml(cfg.dns_primary || "")}" autocomplete="off"></label>
      <label class="ui-field"><span class="ui-field-label">DNS secondary</span>
        <input type="text" id="protocol-dns-secondary" value="${escHtml(cfg.dns_secondary || "")}" autocomplete="off"></label>
      ${disableBtn}`;
  }
  hint.textContent = wgNeedsAwg
    ? t("clients.wg_needs_awg")
    : cfg.enabled
      ? t("proto.save_settings_hint")
      : t("proto.save_enables_hint");
  $("#protocol-modal-status").textContent = "";
  $("#protocol-disable-btn")?.addEventListener("click", () => disableProtocolFromModal(id));
  modal.classList.remove("hidden");
}

async function disableProtocolFromModal(id) {
  const title = (PROTOCOL_META[id] && PROTOCOL_META[id].title) || id;
  const ok = confirm(
    `${t("s.8952d5366d")}${title}?

` +
      t("s.ae5e6ff561") +
      t("s.52ba412df4") +
      t("s.5cbe91e63c") +
      t("s.184a12a2f0") +
      t("common.continue_q")
  );
  if (!ok) return;
  const status = $("#protocol-modal-status");
  const saveBtn = $("#protocol-modal-save");
  if (status) status.textContent = t("common.applying");
  if (saveBtn) saveBtn.disabled = true;
  renderProtocolSteps([t("common.saving_alt")], { running: true });
  let data;
  try {
    data = await api("/api/settings/protocols", {
      method: "PUT",
      body: JSON.stringify({ [id]: { enabled: false } }),
    });
  } catch (err) {
    if (status) status.textContent = err.message || t("common.error");
    renderProtocolSteps([err.message || t("common.error")], { failed: true });
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  if (data?.protocols) {
    protocolsState = data.protocols;
    if (typeof clientsSettings !== "undefined") clientsSettings.protocols = data.protocols;
    renderProtocolsList();
    if (typeof syncExitProtocolOptions === "function") syncExitProtocolOptions();
    if (typeof syncClientGatedNav === "function") syncClientGatedNav();
  }
  if (data?.job_id) {
    await pollProtocolJob(data.job_id, { status, saveBtn });
    return;
  }
  if (saveBtn) saveBtn.disabled = false;
  if (status) status.textContent = t("common.done");
  setTimeout(() => closeProtocolModal(), 800);
}

function closeProtocolModal() {
  stopProtocolJobPoll();
  $("#protocol-modal")?.classList.add("hidden");
}

async function pollProtocolJob(jobId, { status, saveBtn } = {}) {
  stopProtocolJobPoll();
  const startedAt = Date.now();
  const POLL_DEADLINE_MS = 180000;
  let fetchFails = 0;
  const tick = async () => {
    if (Date.now() - startedAt > POLL_DEADLINE_MS) {
      const msg = t("apply.timeout");
      if (status) status.textContent = msg;
      renderProtocolSteps([msg], { failed: true });
      if (saveBtn) saveBtn.disabled = false;
      return;
    }
    let job;
    try {
      job = await api(`/api/settings/protocols/jobs/${encodeURIComponent(jobId)}`);
      fetchFails = 0;
    } catch (err) {
      fetchFails += 1;
      const raw = err && err.message ? String(err.message) : t("job.error");
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw) && fetchFails < 8
          ? null
          : /failed to fetch|networkerror|load failed/i.test(raw)
            ? t("apply.lost_conn")
            : raw;
      if (!msg) {
        protocolJobTimer = setTimeout(tick, 1000);
        return;
      }
      if (status) status.textContent = msg;
      renderProtocolSteps([msg], { failed: true });
      if (saveBtn) saveBtn.disabled = false;
      return;
    }
    if (!job) {
      protocolJobTimer = setTimeout(tick, 800);
      return;
    }
    const lines = Array.isArray(job.lines) ? job.lines : [];
    const running = job.status === "running" || job.status === "pending";
    const failed = job.status === "error";
    renderProtocolSteps(lines.length ? lines : [t("apply.waiting")], {
      failed,
      running,
    });
    if (running) {
      if (status) status.textContent = t("common.applying");
      protocolJobTimer = setTimeout(tick, 700);
      return;
    }
    if (saveBtn) saveBtn.disabled = false;
    if (status) status.textContent = failed ? t("common.has_errors") : t("common.done");
    if (typeof toast === "function") {
      toast(failed ? t("proto.apply_failed") : t("proto.applied"), failed ? "err" : "ok");
    }
    const hint = $("#protocols-status");
    if (hint) hint.textContent = failed ? t("apply.err_short") : t("common.saved");
    await loadProtocolsState();
    renderProtocolsList();
    if (typeof syncExitProtocolOptions === "function") syncExitProtocolOptions();
    if (typeof syncClientGatedNav === "function") syncClientGatedNav();
    if (!failed) {
      setTimeout(() => closeProtocolModal(), 1100);
    }
  };
  tick();
}

async function saveProtocolModal(ev) {
  ev.preventDefault();
  const id = $("#protocol-modal-id")?.value;
  if (!id || !PROTOCOL_META[id]) return;
  const status = $("#protocol-modal-status");
  const saveBtn = $("#protocol-modal-save");
  // Save always enables; disable is a separate button.
  const enabled = true;
  const awgOn = !!(protocolsState && protocolsState.amnezia && protocolsState.amnezia.enabled);
  if (id === "wireguard" && !awgOn) {
    if (status) status.textContent = t("clients.enable_awg_first");
    return;
  }
  const patch = { [id]: { enabled } };
  patch[id].listen_port = Number($("#protocol-listen-port")?.value || 0);
  patch[id].endpoint_host = ($("#protocol-endpoint-host")?.value || "").trim();
  if (id === "vless_reality") {
    patch[id].server_name = ($("#protocol-server-name")?.value || "").trim();
    patch[id].dest = ($("#protocol-dest")?.value || "").trim();
  } else {
    patch[id].dns_primary = ($("#protocol-dns-primary")?.value || "").trim();
    patch[id].dns_secondary = ($("#protocol-dns-secondary")?.value || "").trim();
  }
  if (!patch[id].endpoint_host) {
    if (status) status.textContent = t("clients.need_endpoint");
    return;
  }
  if (status) status.textContent = t("common.applying");
  if (saveBtn) saveBtn.disabled = true;
  renderProtocolSteps([t("common.saving_alt")], { running: true });
  let data;
  try {
    data = await api("/api/settings/protocols", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  } catch (err) {
    if (status) status.textContent = err.message || t("common.error");
    renderProtocolSteps([err.message || t("common.error")], { failed: true });
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  if (!data || !data.protocols) {
    if (status) status.textContent = t("common.error");
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  protocolsState = data.protocols;
  if (typeof clientsSettings !== "undefined") clientsSettings.protocols = data.protocols;
  renderProtocolsList();
  if (typeof syncExitProtocolOptions === "function") syncExitProtocolOptions();
  if (typeof syncClientGatedNav === "function") syncClientGatedNav();

  if (data.job_id) {
    renderProtocolSteps(data.steps || [t("common.saved_applying")], { running: true });
    await pollProtocolJob(data.job_id, { status, saveBtn });
    return;
  }

  const stepLines = Array.isArray(data.steps) ? data.steps.filter(Boolean) : [];
  const failed = data.ok === false || stepLines.some((s) => /FAIL/i.test(String(s)));
  renderProtocolSteps(stepLines.length ? stepLines : [failed ? t("common.error") : t("common.done")], { failed });
  if (status) status.textContent = failed ? t("common.has_errors") : t("common.done");
  if (saveBtn) saveBtn.disabled = false;
  if (typeof toast === "function") {
    toast(failed ? t("proto.apply_failed") : t("proto.applied"), failed ? "err" : "ok");
  }
  const hint = $("#protocols-status");
  if (hint) hint.textContent = failed ? t("apply.err_short") : t("common.saved");
  if (!failed) {
    setTimeout(() => closeProtocolModal(), 900);
  }
}

async function initProtocolsUi() {
  await loadProtocolsState();
  renderProtocolsList();
  if (typeof syncClientGatedNav === "function") syncClientGatedNav();
  document.querySelectorAll("[data-close-protocol-modal]").forEach((el) => {
    el.addEventListener("click", closeProtocolModal);
  });
  $("#protocol-modal-form")?.addEventListener("submit", saveProtocolModal);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initProtocolsUi();
  });
} else {
  initProtocolsUi();
}

const _origLoadClients = typeof loadClientsSettings === "function" ? loadClientsSettings : null;
if (_origLoadClients) {
  window.loadClientsSettings = async function wrappedLoadClients(opts) {
    const out = await _origLoadClients(opts);
    if (typeof clientsSettings !== "undefined" && clientsSettings.protocols) {
      protocolsState = clientsSettings.protocols;
      renderProtocolsList();
      if (typeof syncExitProtocolOptions === "function") syncExitProtocolOptions();
      if (typeof syncClientGatedNav === "function") syncClientGatedNav();
    }
    return out;
  };
}
