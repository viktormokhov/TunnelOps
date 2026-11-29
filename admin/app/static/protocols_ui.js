/* Settings → Protocols tile + modal (persist via /api/settings/protocols). */

let protocolsState = null;
let suggestedEndpointHost = "";
let protocolJobTimer = null;

/* Settings tile is client inbounds only — exit protocols live in Exits UI. */
const PROTOCOL_META = {
  amnezia: {
    title: "AmneziaWG 3.x",
    desc: "Клиенты · AmneziaWG",
    inbound: true,
  },
  wireguard: {
    title: "WireGuard",
    desc: "Клиенты · plain WG",
    inbound: true,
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
    ? '<span class="proto-badge is-on">вкл</span>'
    : '<span class="proto-badge is-off">выкл</span>';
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
      const last = i === items.length - 1;
      const cls = bad ? "is-err" : last && running ? "is-run" : "is-ok";
      return `<li class="protocol-apply-step ${cls}"><span class="protocol-apply-mark" aria-hidden="true"></span><span class="protocol-apply-text">${escHtml(line)}</span></li>`;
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
        <span class="client-detail-all-traffic-text">Включить для клиентов</span>
      </label>
      ${wgNeedsAwg ? '<p class="hint" style="margin:0.15rem 0 0.5rem">Сначала включите AmneziaWG — plain WG сейчас использует его контейнер.</p>' : ""}`;
  const endpointVal = (cfg.endpoint_host || suggestedEndpointHost || "").trim();
  fields.innerHTML = `${enabledToggle}
      <label class="ui-field"><span class="ui-field-label">Listen port (UDP)</span>
        <input type="number" id="protocol-listen-port" min="1" max="65535" value="${escHtml(String(cfg.listen_port || ""))}"></label>
      <label class="ui-field"><span class="ui-field-label">Адрес сервера для клиентов</span>
        <input type="text" id="protocol-endpoint-host" value="${escHtml(endpointVal)}" placeholder="IP или домен, куда стучится клиент" autocomplete="off"></label>
      <p class="hint" style="margin:0.15rem 0 0.5rem">Пишется в конфиг клиента как <code>Endpoint</code>. Не влияет на доступ к админке.</p>
      <label class="ui-field"><span class="ui-field-label">DNS primary</span>
        <input type="text" id="protocol-dns-primary" value="${escHtml(cfg.dns_primary || "")}" autocomplete="off"></label>
      <label class="ui-field"><span class="ui-field-label">DNS secondary</span>
        <input type="text" id="protocol-dns-secondary" value="${escHtml(cfg.dns_secondary || "")}" autocomplete="off"></label>`;
  hint.textContent = wgNeedsAwg
    ? "WireGuard без AmneziaWG включить нельзя."
    : "Сохранение с «вкл»: сборка образа (если нет), контейнер, UDP-порт, ufw — шаги ниже вживую.";
  $("#protocol-modal-status").textContent = "";
  modal.classList.remove("hidden");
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
      const msg = "Таймаут apply (админка не получила ответ). Проверьте контейнер и попробуйте ещё раз.";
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
      const raw = err && err.message ? String(err.message) : "Ошибка job";
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw) && fetchFails < 8
          ? null
          : /failed to fetch|networkerror|load failed/i.test(raw)
            ? "Связь с админкой пропала во время apply (часто после recreate vpn-core). Обновите страницу и проверьте протокол."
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
    renderProtocolSteps(lines.length ? lines : ["Жду вывод apply…"], {
      failed,
      running,
    });
    if (running) {
      if (status) status.textContent = "Применяю…";
      protocolJobTimer = setTimeout(tick, 700);
      return;
    }
    if (saveBtn) saveBtn.disabled = false;
    if (status) status.textContent = failed ? "Есть ошибки" : "Готово";
    if (typeof toast === "function") {
      toast(failed ? "Протокол: ошибка apply" : "Протокол применён", failed ? "err" : "ok");
    }
    const hint = $("#protocols-status");
    if (hint) hint.textContent = failed ? "Ошибка apply" : "Сохранено";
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
  const enabled = !!$("#protocol-enabled")?.checked;
  const awgOn = !!(protocolsState && protocolsState.amnezia && protocolsState.amnezia.enabled);
  if (id === "wireguard" && enabled && !awgOn) {
    if (status) status.textContent = "Сначала включите AmneziaWG";
    return;
  }
  const patch = { [id]: { enabled } };
  patch[id].listen_port = Number($("#protocol-listen-port")?.value || 0);
  patch[id].endpoint_host = ($("#protocol-endpoint-host")?.value || "").trim();
  patch[id].dns_primary = ($("#protocol-dns-primary")?.value || "").trim();
  patch[id].dns_secondary = ($("#protocol-dns-secondary")?.value || "").trim();
  if (enabled && !patch[id].endpoint_host) {
    if (status) status.textContent = "Укажите адрес сервера для клиентов (IP или домен)";
    return;
  }
  const wasOn = !!(protocolsState && protocolsState[id] && protocolsState[id].enabled);
  if (wasOn && !enabled) {
    const title = (PROTOCOL_META[id] && PROTOCOL_META[id].title) || id;
    const ok = confirm(
      `Выключить ${title}?\n\n` +
        "• Клиенты этого протокола потеряют VPN\n" +
        "• Контейнер/порт inbound остановятся\n" +
        "• Админка с WAN (SERVER_IP:8088) останется\n" +
        "• Доступ по VPN VIP с телефона пропадёт, если больше нет активного inbound\n\n" +
        "Продолжить?"
    );
    if (!ok) return;
  }
  if (status) status.textContent = "Применяю…";
  if (saveBtn) saveBtn.disabled = true;
  renderProtocolSteps(["Сохранение…"], { running: true });
  let data;
  try {
    data = await api("/api/settings/protocols", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  } catch (err) {
    if (status) status.textContent = err.message || "Ошибка";
    renderProtocolSteps([err.message || "Ошибка"], { failed: true });
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  if (!data || !data.protocols) {
    if (status) status.textContent = "Ошибка";
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  protocolsState = data.protocols;
  if (typeof clientsSettings !== "undefined") clientsSettings.protocols = data.protocols;
  renderProtocolsList();
  if (typeof syncExitProtocolOptions === "function") syncExitProtocolOptions();
  if (typeof syncClientGatedNav === "function") syncClientGatedNav();

  if (data.job_id) {
    renderProtocolSteps(data.steps || ["Сохранено, apply…"], { running: true });
    await pollProtocolJob(data.job_id, { status, saveBtn });
    return;
  }

  const stepLines = Array.isArray(data.steps) ? data.steps.filter(Boolean) : [];
  const failed = data.ok === false || stepLines.some((s) => /FAIL/i.test(String(s)));
  renderProtocolSteps(stepLines.length ? stepLines : [failed ? "Ошибка" : "Готово"], { failed });
  if (status) status.textContent = failed ? "Есть ошибки" : "Готово";
  if (saveBtn) saveBtn.disabled = false;
  if (typeof toast === "function") {
    toast(failed ? "Протокол: ошибка apply" : "Протокол применён", failed ? "err" : "ok");
  }
  const hint = $("#protocols-status");
  if (hint) hint.textContent = failed ? "Ошибка apply" : "Сохранено";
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
