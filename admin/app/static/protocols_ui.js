/* Settings → Protocols tile + modal (persist via /api/settings/protocols). */

let protocolsState = null;
let suggestedEndpointHost = "";
let protocolJobTimer = null;
/** @type {Array<{proto:string,port:number,process?:string}>} */
let listenPortsState = [];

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
  if (data && Array.isArray(data.listen_ports)) {
    listenPortsState = data.listen_ports;
  }
  return protocolsState;
}

function formatListenPortsHint(transport) {
  const want = String(transport || "").toLowerCase();
  const matched = (listenPortsState || []).filter((r) => !want || r.proto === want);
  const other = want
    ? (listenPortsState || []).filter((r) => r.proto && r.proto !== want)
    : [];
  const rows = [...matched, ...other];
  if (!rows.length) {
    return `<span class="ports-busy-label">${escHtml(t("proto.ports_unknown"))}</span>`;
  }
  const limit = 16;
  const chips = rows.slice(0, limit).map((r) => {
    const proto = String(r.proto || "").toUpperCase();
    const who = r.process ? String(r.process) : "";
    const title = who ? `${proto}/${r.port} · ${who}` : `${proto}/${r.port}`;
    const dim = want && r.proto !== want ? " is-other" : "";
    return `<span class="port-chip${dim}" title="${escHtml(title)}"><span class="port-chip-proto">${escHtml(proto)}</span><span class="port-chip-num">${escHtml(String(r.port))}</span>${who ? `<span class="port-chip-who">${escHtml(who)}</span>` : ""}</span>`;
  });
  const more = rows.length > limit
    ? `<span class="port-chip is-more">+${rows.length - limit}</span>`
    : "";
  return `<span class="ports-busy-label">${escHtml(t("proto.ports_busy"))}</span><span class="ports-busy-list">${chips.join("")}${more}</span>`;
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
  // Block turning WG on without AWG; if WG was already on, leave toggle so it can be turned off.
  const enableLocked = wgNeedsAwg && !cfg.enabled;
  const enabledToggle = `
      <label class="client-detail-all-traffic" for="protocol-enabled">
        <input type="checkbox" id="protocol-enabled" class="ui-toggle" ${cfg.enabled && !enableLocked ? "checked" : ""}${enableLocked ? " disabled" : ""}>
        <span class="toggle-ui" aria-hidden="true"></span>
        <span class="client-detail-all-traffic-text">${escHtml(t("clients.enable_for"))}</span>
      </label>
      ${wgNeedsAwg ? `<p class="hint" style="margin:0.15rem 0 0.5rem">${escHtml(t("proto.enable_awg_first"))}</p>` : ""}`;
  const endpointVal = (cfg.endpoint_host || suggestedEndpointHost || "").trim();
  const transport = (meta.transport || "udp").toUpperCase();
  const defaultVlessPort = 8443;
  const portsHint = `<div class="ports-busy" id="protocol-ports-hint">${formatListenPortsHint(meta.transport)}</div>`;
  if (id === "vless_reality") {
    const sniVal = cfg.server_name || "www.vk.com";
    const destVal = cfg.dest || `${sniVal}:443`;
    const sniField =
      typeof sniComboFieldHtml === "function"
        ? sniComboFieldHtml({ inputId: "protocol-server-name", value: sniVal, placeholder: "www.vk.com" })
        : `<input type="text" id="protocol-server-name" value="${escHtml(sniVal)}" autocomplete="off" spellcheck="false">`;
    fields.innerHTML = `${enabledToggle}
      <label class="ui-field"><span class="ui-field-label">Listen port (${transport})</span>
        <input type="number" id="protocol-listen-port" class="no-spin" min="1" max="65535" inputmode="numeric" value="${escHtml(String(cfg.listen_port || defaultVlessPort))}" autocomplete="off"></label>
      ${portsHint}
      <label class="ui-field"><span class="ui-field-label">${escHtml(t("proto.endpoint_host"))}</span>
        <input type="text" id="protocol-endpoint-host" value="${escHtml(endpointVal)}" autocomplete="off" placeholder="${escHtml(t("clients.endpoint_label"))}"></label>
      <label class="ui-field"><span class="ui-field-label">SNI / server_name</span>
        ${sniField}</label>
      <p class="hint ui-field-hint">${escHtml(t("proto.sni_hint"))}</p>
      <label class="ui-field"><span class="ui-field-label">Reality dest <span class="hint-inline">${escHtml(t("exit.dest_hint"))}</span></span>
        <input type="text" id="protocol-dest" value="${escHtml(destVal)}" autocomplete="off" spellcheck="false"></label>
      <p class="hint ui-field-hint">${escHtml(t("proto.dest_hint"))}</p>`;
    if (typeof wireSniCombo === "function") {
      wireSniCombo(fields, { destInputId: "protocol-dest" });
    }
  } else {
    fields.innerHTML = `${enabledToggle}
      <label class="ui-field"><span class="ui-field-label">Listen port (${transport})</span>
        <input type="number" id="protocol-listen-port" class="no-spin" min="1" max="65535" inputmode="numeric" value="${escHtml(String(cfg.listen_port || ""))}" autocomplete="off"></label>
      ${portsHint}
      <label class="ui-field"><span class="ui-field-label">${escHtml(t("proto.endpoint_host"))}</span>
        <input type="text" id="protocol-endpoint-host" value="${escHtml(endpointVal)}" autocomplete="off" placeholder="${escHtml(t("clients.endpoint_label"))}"></label>
      <p class="hint" style="margin:0.15rem 0 0.5rem">${escHtml(t("proto.endpoint_hint"))}</p>
      <label class="ui-field"><span class="ui-field-label">DNS primary</span>
        <input type="text" id="protocol-dns-primary" value="${escHtml(cfg.dns_primary || "")}" autocomplete="off"></label>
      <label class="ui-field"><span class="ui-field-label">DNS secondary</span>
        <input type="text" id="protocol-dns-secondary" value="${escHtml(cfg.dns_secondary || "")}" autocomplete="off"></label>`;
  }
  hint.textContent = wgNeedsAwg
    ? t("clients.wg_needs_awg")
    : t("proto.save_on_hint");
  $("#protocol-modal-status").textContent = "";
  modal.classList.remove("hidden");
  // Refresh occupancy when opening (ss can change after apply).
  loadProtocolsState().then(() => {
    const el = $("#protocol-ports-hint");
    if (el) el.innerHTML = formatListenPortsHint(meta.transport);
  }).catch(() => {});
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
    if (typeof renderClientsTable === "function") renderClientsTable();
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
  const enabled = !!$("#protocol-enabled")?.checked;
  const awgOn = !!(protocolsState && protocolsState.amnezia && protocolsState.amnezia.enabled);
  if (id === "wireguard" && enabled && !awgOn) {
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
  if (enabled && !patch[id].endpoint_host) {
    if (status) status.textContent = t("clients.need_endpoint");
    return;
  }
  if (enabled) {
    const port = Number(patch[id].listen_port || 0);
    const transport = String((PROTOCOL_META[id] && PROTOCOL_META[id].transport) || "").toLowerCase();
    const prev = (protocolsState && protocolsState[id]) || {};
    const ignore =
      prev.enabled && prev.listen_port ? Number(prev.listen_port) : null;
    const clash = (listenPortsState || []).find((r) => {
      const p = Number(r.port);
      if (!port || p !== port) return false;
      if (ignore != null && p === ignore) return false;
      const proto = String(r.proto || "").toLowerCase();
      return !transport || !proto || proto === transport;
    });
    if (clash) {
      const detail = `${String(clash.proto || "").toUpperCase()}/${clash.port}${
        clash.process ? ` (${clash.process})` : ""
      }`;
      const msg = (t("proto.port_busy") || "Port busy: {detail}")
        .replace("{port}", String(port))
        .replace("{detail}", detail);
      if (status) status.textContent = msg;
      return;
    }
  }
  const wasOn = !!(protocolsState && protocolsState[id] && protocolsState[id].enabled);
  if (wasOn && !enabled) {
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
  if (typeof renderClientsTable === "function") renderClientsTable();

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
