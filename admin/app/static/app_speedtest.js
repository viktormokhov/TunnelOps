// Exit path speedtest modal. Classic globals.

const SPEEDTEST_PING_HOST = "1.1.1.1";
const SPEEDTEST_SPEED_HOST = "speed.cloudflare.com";

function _speedtestSetGauge(kind, ratio, { animate = true } = {}) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const arc = $(`#speedtest-arc-${kind}`);
  const needle = $(`#speedtest-needle-${kind}`);
  const apply = () => {
    if (arc) arc.style.strokeDasharray = `${(r * 100).toFixed(1)} 100`;
    if (needle) needle.style.transform = `rotate(${(-90 + r * 180).toFixed(1)}deg)`;
  };
  if (!animate) {
    [arc, needle].forEach((el) => el?.classList.add("is-instant"));
    apply();
    requestAnimationFrame(() => {
      [arc, needle].forEach((el) => el?.classList.remove("is-instant"));
    });
    return;
  }
  apply();
}

function _speedtestFreezeGauges() {
  ["down", "up", "ping"].forEach((kind) => {
    const arc = $(`#speedtest-arc-${kind}`);
    const needle = $(`#speedtest-needle-${kind}`);
    if (needle) {
      const tr = getComputedStyle(needle).transform;
      needle.style.animation = "none";
      needle.style.transform = tr === "none" ? "rotate(-90deg)" : tr;
    }
    if (arc) {
      const dash = getComputedStyle(arc).strokeDasharray;
      arc.style.animation = "none";
      if (dash) arc.style.strokeDasharray = dash;
    }
  });
}

function _speedtestClearAnimOverride() {
  ["down", "up", "ping"].forEach((kind) => {
    const arc = $(`#speedtest-arc-${kind}`);
    const needle = $(`#speedtest-needle-${kind}`);
    needle?.style.removeProperty("animation");
    arc?.style.removeProperty("animation");
  });
}

function _speedtestReset({ animate = false } = {}) {
  _speedtestClearAnimOverride();
  ["down", "up", "ping"].forEach((k) => _speedtestSetGauge(k, 0, { animate }));
  const na = t("exits.speed_na");
  if ($("#speedtest-down-value")) $("#speedtest-down-value").textContent = na;
  if ($("#speedtest-up-value")) $("#speedtest-up-value").textContent = na;
  if ($("#speedtest-ping-value")) $("#speedtest-ping-value").textContent = na;
  if ($("#speedtest-meta")) $("#speedtest-meta").innerHTML = "";
  if ($("#speedtest-status")) $("#speedtest-status").textContent = "";
}

function _speedtestUpdateTarget(probe = null) {
  const el = $("#speedtest-target");
  const how = $("#speedtest-how");
  const sel = $("#speedtest-exit");
  if (!el || !sel) return;
  const id = (sel.value || "").trim();
  const ping = (probe && probe.ping_target) || SPEEDTEST_PING_HOST;
  const speed = (probe && probe.speed_host) || SPEEDTEST_SPEED_HOST;
  if (id === "direct") {
    el.textContent = t("exits.speed_target_direct", { ping, speed });
  } else {
    const ex = (routingSettings.exits || []).find((row) => row.id === id);
    el.textContent = t("exits.speed_target_exit", {
      label: (ex && (ex.label || ex.id)) || id,
      ping,
      speed,
    });
  }
  if (how) {
    const sizeMb = _speedtestSizeMb();
    how.textContent = t("exits.speed_how", { n: sizeMb });
  }
}

function _speedtestSizeMb() {
  const raw = Number($("#speedtest-size")?.value || 5);
  return [5, 10, 25, 50, 100].includes(raw) ? raw : 5;
}

function _speedtestMethodLabel(method) {
  const key = `exits.speed_method_${String(method || "").toLowerCase()}`;
  const label = t(key);
  return label === key ? String(method || "") : label;
}

function openSpeedtestModal() {
  const modal = $("#speedtest-modal");
  const sel = $("#speedtest-exit");
  if (!modal || !sel) return;
  const exits = routingSettings.exits || [];
  const def = routingSettings.default_exit || (exits[0] && exits[0].id) || "";
  const directLabel = t("exits.speed_direct");
  const opts = [
    `<option value="direct">${escHtml(directLabel)}</option>`,
    ...exits.map((ex) => {
      const id = escHtml(ex.id);
      const label = escHtml(ex.label || ex.id);
      const selected = ex.id === def ? " selected" : "";
      return `<option value="${id}"${selected}>${label} (${id})</option>`;
    }),
  ];
  sel.innerHTML = opts.join("");
  _speedtestReset({ animate: false });
  _speedtestUpdateTarget();
  modal.classList.remove("hidden");
}

function closeSpeedtestModal() {
  $("#speedtest-modal")?.classList.add("hidden");
  _speedtestCard()?.classList.remove("is-running");
}

function _speedtestMetaChip(label, value) {
  return `<div class="speedtest-chip"><span class="speedtest-chip-label">${escHtml(label)}</span><span class="speedtest-chip-value">${value}</span></div>`;
}

function _speedtestCard() {
  return $("#speedtest-modal .speedtest-card");
}

async function runSpeedtest() {
  const exitId = ($("#speedtest-exit")?.value || "").trim();
  const status = $("#speedtest-status");
  const btn = $("#speedtest-run");
  const card = _speedtestCard();
  if (!exitId) {
    if (status) status.textContent = t("common.error");
    return;
  }
  await withButtonSaving(btn, async () => {
    _speedtestReset({ animate: false });
    card?.classList.add("is-running");
    if (status) status.textContent = t("exits.speedtest_running");
    let data = null;
    try {
      data = await api(`/api/exits/${encodeURIComponent(exitId)}/path-check`, {
        method: "POST",
        body: JSON.stringify({ size_mb: _speedtestSizeMb() }),
      });
    } catch (_) {
      data = null;
    }
    if (!data) {
      card?.classList.remove("is-running");
      if (status) status.textContent = t("common.error");
      return;
    }
    if (!data.ok) {
      card?.classList.remove("is-running");
      if (status) status.textContent = t("exits.speedtest_fail", { error: data.error || "fail" });
      return;
    }
    if (status) status.textContent = "";
    const down = data.download_mbps;
    const up = data.upload_mbps;
    const ping = data.latency_ms;
    const jitter = data.jitter_ms;
    const downRatio = down == null ? 0 : Math.min(1, Number(down) / 200);
    const upRatio = up == null ? 0 : Math.min(1, Number(up) / 100);
    const pingRatio = ping == null ? 0 : Math.min(1, Number(ping) / 300);
    // Freeze mid-sweep, then ease to result (no snap through zero).
    _speedtestFreezeGauges();
    card?.classList.remove("is-running");
    requestAnimationFrame(() => {
      _speedtestClearAnimOverride();
      requestAnimationFrame(() => {
        _speedtestSetGauge("down", downRatio);
        _speedtestSetGauge("up", upRatio);
        _speedtestSetGauge("ping", pingRatio);
      });
    });
    const na = t("exits.speed_na");
    $("#speedtest-down-value").textContent =
      down == null ? na : t("exits.speed_mbps", { n: Number(down).toFixed(1) });
    $("#speedtest-up-value").textContent =
      up == null ? na : t("exits.speed_mbps", { n: Number(up).toFixed(1) });
    $("#speedtest-ping-value").textContent =
      ping == null ? na : t("exits.speed_ms", { n: Math.round(Number(ping)) });
    const chips = [];
    if (jitter != null) {
      chips.push(_speedtestMetaChip(t("exits.speed_jitter"), escHtml(t("exits.speed_ms", { n: Math.round(Number(jitter)) }))));
    }
    if (data.min_ms != null && data.max_ms != null) {
      chips.push(_speedtestMetaChip(
        t("exits.speed_range"),
        `${Math.round(data.min_ms)}–${Math.round(data.max_ms)} ms`,
      ));
    }
    if (data.method) {
      chips.push(_speedtestMetaChip(t("exits.speed_latency_via"), escHtml(_speedtestMethodLabel(data.method))));
    }
    if (data.size_mb != null) {
      chips.push(_speedtestMetaChip(t("exits.speed_size"), `${Number(data.size_mb)} MB`));
    }
    $("#speedtest-meta").innerHTML = chips.join("");
    _speedtestUpdateTarget({
      ping_target: data.ping_target || SPEEDTEST_PING_HOST,
      speed_host: data.speed_host || SPEEDTEST_SPEED_HOST,
    });
  });
}

$("#exits-speedtest-open")?.addEventListener("click", () => openSpeedtestModal());
$("#speedtest-run")?.addEventListener("click", () => runSpeedtest());
$("#speedtest-exit")?.addEventListener("change", () => _speedtestUpdateTarget());
$("#speedtest-size")?.addEventListener("change", () => _speedtestUpdateTarget());
$$("[data-close-speedtest-modal]").forEach((el) => {
  el.addEventListener("click", () => closeSpeedtestModal());
});
