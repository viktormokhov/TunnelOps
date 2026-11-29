/* Per-client route overrides modal + suggest checklist */
(() => {
  let modalVpn = null;
  let draft = [];
  let presets = [];
  let suggestDraft = { seed: "", route: "", domains: [], cidrs: [], notes: "" };

  const TRASH_SVG =
    '<svg class="icon-trash" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9 7V5h6v2M10 11v6M14 11v6M7 7l1 13h8l1-13"/></svg>';

  const labelForRoute = (id) => {
    if (typeof window.routeLabel === "function") return window.routeLabel(id);
    const choices = window.clientsSettings?.route_choices || window.routingSettings?.route_choices || [];
    const hit = (Array.isArray(choices) ? choices : Object.values(choices || {})).find((c) => c.id === id);
    if (hit?.label) return hit.label;
    if (id === "direct") return "Direct";
    return id || "—";
  };

  const routeOptionsHtml = () => {
    const choices = window.clientsSettings?.route_choices;
    if (Array.isArray(choices) && choices.length) {
      return choices
        .map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.label || c.id)}</option>`)
        .join("");
    }
    const exits = window.routingSettings?.custom_exits || window.routingSettings?.exits || [];
    const base = [["direct", labelForRoute("direct")]];
    for (const ex of exits) {
      if (ex?.id && ex.id !== "direct") base.push([ex.id, ex.label || labelForRoute(ex.id)]);
    }
    return base.map(([id, label]) => `<option value="${escHtml(id)}">${escHtml(label)}</option>`).join("");
  };

  async function ensurePresets() {
    try {
      const data = await api("/api/route-presets");
      presets = data.presets || [];
    } catch {
      presets = [];
    }
  }

  function formatPreview(domains, cidrs) {
    const d = domains || [];
    const c = cidrs || [];
    if (!d.length && !c.length) {
      return `<span class="hint">Нет доменов и CIDR</span>`;
    }
    const domHtml = d.length
      ? `<div class="route-preview-block"><span class="route-preview-label">Домены (${d.length})</span><div class="route-preview-chips">${d
          .map((x) => `<code class="route-preview-chip">${escHtml(x)}</code>`)
          .join("")}</div></div>`
      : "";
    const cidrHtml = c.length
      ? `<div class="route-preview-block"><span class="route-preview-label">CIDR / подсети (${c.length})</span><div class="route-preview-chips">${c
          .map((x) => `<code class="route-preview-chip">${escHtml(x)}</code>`)
          .join("")}</div></div>`
      : "";
    return domHtml + cidrHtml;
  }

  function updatePresetPreview() {
    const box = $("#client-route-preset-preview");
    if (!box) return;
    const id = $("#client-route-preset")?.value || "";
    const meta = presets.find((p) => p.id === id);
    if (!meta) {
      box.innerHTML = `<span class="hint">Выберите пресет — покажем домены и CIDR</span>`;
      return;
    }
    box.innerHTML = formatPreview(meta.domains, meta.cidrs);
  }

  function renderList() {
    const list = $("#client-routes-list");
    const count = $("#client-routes-modal-count");
    if (!list) return;
    if (!draft.length) {
      list.innerHTML = `<li class="hint">Нет правил</li>`;
    } else {
      list.innerHTML = draft
        .map((row, idx) => {
          const n = (row.domains || []).length;
          const m = (row.cidrs || []).length;
          const routeName = labelForRoute(row.route);
          const details = [
            ...(row.domains || []).slice(0, 4),
            ...(row.cidrs || []).slice(0, 2),
          ]
            .map((x) => `<code class="route-preview-chip">${escHtml(x)}</code>`)
            .join("");
          const more = n + m > 6 ? `<span class="hint">+${n + m - 6}</span>` : "";
          return `<li class="site-block-item route-rule-item">
            <div class="route-rule-main">
              <div class="route-rule-title">
                <strong>${escHtml(row.label || row.preset || "?")}</strong>
                <span class="hint">→ ${escHtml(routeName)}</span>
                <span class="hint">· ${n} дом. / ${m} cidr</span>
              </div>
              <div class="route-preview-chips">${details}${more}</div>
            </div>
            <button type="button" class="site-block-remove" data-idx="${idx}" title="Удалить" aria-label="Удалить">${TRASH_SVG}</button>
          </li>`;
        })
        .join("");
      $$(".site-block-remove", list).forEach((btn) => {
        btn.addEventListener("click", () => {
          draft = draft.filter((_, i) => i !== Number(btn.dataset.idx));
          renderList();
        });
      });
    }
    if (count) count.textContent = `Правил: ${draft.length}`;
  }

  function fillPresetSelect() {
    const sel = $("#client-route-preset");
    if (!sel) return;
    sel.innerHTML =
      `<option value="">Пресет…</option>` +
      presets.map((p) => `<option value="${escHtml(p.id)}">${escHtml(p.label)}</option>`).join("");
  }

  function fillRouteSelects() {
    const html = routeOptionsHtml();
    ["#client-route-preset-route", "#client-route-custom-route", "#route-suggest-route"].forEach((sel) => {
      const el = $(sel);
      if (el) el.innerHTML = html;
    });
  }

  function remountSelects() {
    if (window.mountFancySelects) {
      window.mountFancySelects(document.getElementById("client-routes-modal") || document);
      window.mountFancySelects(document.getElementById("route-suggest-modal") || document);
      ["#client-route-preset", "#client-route-preset-route", "#client-route-custom-route", "#route-suggest-route"].forEach(
        (s) => {
          const el = $(s);
          if (el) el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      );
    }
  }

  window.openClientRoutesModal = async function openClientRoutesModal(vpnIp, name) {
    modalVpn = vpnIp;
    draft = [...(window.clientRoutesState?.get(vpnIp) || [])].map((r) => ({
      ...r,
      domains: [...(r.domains || [])],
      cidrs: [...(r.cidrs || [])],
    }));
    await ensurePresets();
    fillPresetSelect();
    fillRouteSelects();
    remountSelects();
    updatePresetPreview();
    $("#client-routes-modal-title").textContent = `Маршруты · ${name || vpnIp}`;
    $("#client-routes-modal-subtitle").textContent = vpnIp || "";
    const seed = $("#client-route-seed");
    if (seed) seed.value = "";
    const seedPreview = $("#client-route-seed-preview");
    if (seedPreview) seedPreview.innerHTML = `<span class="hint">После «Найти» покажем домены и CIDR</span>`;
    renderList();
    $("#client-routes-modal")?.classList.remove("hidden");
  };

  function closeRoutesModal() {
    $("#client-routes-modal")?.classList.add("hidden");
    modalVpn = null;
    draft = [];
  }

  function applyRoutesModal() {
    if (modalVpn && window.clientRoutesState) {
      window.clientRoutesState.set(
        modalVpn,
        draft.map((r) => ({ ...r }))
      );
    }
    closeRoutesModal();
    if (typeof window.renderClientsTable === "function") window.renderClientsTable();
  }

  function addPresetRow() {
    const preset = $("#client-route-preset")?.value;
    const route = $("#client-route-preset-route")?.value || (typeof fallbackExitId==="function"?fallbackExitId():"");
    const meta = presets.find((p) => p.id === preset);
    if (!meta || !modalVpn) return;
    draft = draft.filter((r) => !(r.preset === preset));
    draft.push({
      vpn_ip: modalVpn,
      preset: meta.id,
      label: meta.label,
      route,
      domains: [...(meta.domains || [])],
      cidrs: [...(meta.cidrs || [])],
    });
    renderList();
  }

  function renderSuggestChecks() {
    const dBox = $("#route-suggest-domains");
    const cBox = $("#route-suggest-cidrs");
    const notes = $("#route-suggest-notes");
    const alertEl = $("#route-suggest-alert");
    const checkRow = (kind, d, i) =>
      `<label class="route-suggest-item">` +
      `<input class="route-suggest-check" type="checkbox" data-kind="${kind}" data-idx="${i}" checked>` +
      `<span class="route-suggest-check-ui" aria-hidden="true"></span>` +
      `<code>${escHtml(d)}</code></label>`;
    if (dBox) {
      dBox.innerHTML =
        (suggestDraft.domains || [])
          .map((d, i) => checkRow("domain", d, i))
          .join("") || `<span class="hint">Нет доменов</span>`;
    }
    if (cBox) {
      cBox.innerHTML =
        (suggestDraft.cidrs || [])
          .map((d, i) => checkRow("cidr", d, i))
          .join("") || `<span class="hint">Нет CIDR</span>`;
    }
    if (alertEl) {
      const warns = (suggestDraft.warnings || []).filter(Boolean);
      if (warns.length) {
        alertEl.textContent = warns.join(" · ");
        alertEl.classList.remove("hidden");
      } else {
        alertEl.textContent = "";
        alertEl.classList.add("hidden");
      }
    }
    const llmBox = document.getElementById("route-suggest-llm");
    const srcEl = document.getElementById("route-suggest-source");
    const srcMap = { gather: "DNS и история", "gather+llm": "DNS + LLM" };
    const src = srcMap[suggestDraft.source] || suggestDraft.source || "";
    let noteText = (suggestDraft.notes || "").trim();
    if (!noteText && suggestDraft.source === "gather+llm") noteText = "LLM отфильтровал кандидаты без текстового комментария.";
    if (!noteText && suggestDraft.source === "gather") noteText = "LLM недоступен или не ответил — показаны только DNS/история.";
    if (notes) notes.textContent = noteText;
    if (srcEl) srcEl.textContent = src ? ("Источник: " + src) : "";
    if (llmBox) llmBox.classList.toggle("hidden", !(noteText || src));
    const seedPreview = $("#client-route-seed-preview");
    if (seedPreview) {
      seedPreview.innerHTML = formatPreview(suggestDraft.domains, suggestDraft.cidrs);
    }
  }

  async function runSuggest() {
    const seed = ($("#client-route-seed")?.value || "").trim();
    const route = $("#client-route-custom-route")?.value || (typeof fallbackExitId==="function"?fallbackExitId():"");
    if (!seed || !modalVpn) return;
    const btn = $("#client-route-suggest-btn");
    if (btn) {
      btn.disabled = true;
      btn.classList.add("is-saving");
    }
    try {
      const data = await api(`/api/clients/${encodeURIComponent(modalVpn)}/route-suggest`, {
        method: "POST",
        body: JSON.stringify({ seed }),
      });
      suggestDraft = {
        seed: data.seed || seed,
        route,
        domains: data.domains || [],
        cidrs: data.cidrs || [],
        notes: data.notes || "",
        warnings: data.warnings || [],
        source: data.source,
      };
      fillRouteSelects();
      const rsel = $("#route-suggest-route");
      if (rsel) rsel.value = route;
      remountSelects();
      renderSuggestChecks();
      $("#route-suggest-modal")?.classList.remove("hidden");
    } catch (err) {
      alert(err?.message || String(err));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("is-saving");
      }
    }
  }

  function confirmSuggest() {
    const route = $("#route-suggest-route")?.value || suggestDraft.route || (typeof fallbackExitId==="function"?fallbackExitId():"");
    const domains = [];
    const cidrs = [];
    $$('#route-suggest-domains input[type="checkbox"]').forEach((el) => {
      if (el.checked) domains.push(suggestDraft.domains[Number(el.dataset.idx)]);
    });
    $$('#route-suggest-cidrs input[type="checkbox"]').forEach((el) => {
      if (el.checked) cidrs.push(suggestDraft.cidrs[Number(el.dataset.idx)]);
    });
    if (!domains.length && !cidrs.length) {
      alert("Выберите хотя бы один домен или CIDR");
      return;
    }
    const label = suggestDraft.seed;
    draft = draft.filter((r) => r.preset || (r.label || "").toLowerCase() !== label.toLowerCase());
    draft.push({
      vpn_ip: modalVpn,
      label,
      route,
      domains,
      cidrs,
    });
    $("#route-suggest-modal")?.classList.add("hidden");
    renderList();
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("#client-routes-modal-apply")?.addEventListener("click", () => applyRoutesModal());
    $("#client-route-add-preset")?.addEventListener("click", () => addPresetRow());
    $("#client-route-suggest-btn")?.addEventListener("click", () => runSuggest());
    $("#route-suggest-confirm")?.addEventListener("click", () => confirmSuggest());
    $("#client-route-preset")?.addEventListener("change", () => updatePresetPreview());
    $$("[data-close-client-routes-modal]").forEach((el) =>
      el.addEventListener("click", () => closeRoutesModal())
    );
    $$("[data-close-route-suggest-modal]").forEach((el) =>
      el.addEventListener("click", () => $("#route-suggest-modal")?.classList.add("hidden"))
    );
  });
})();
