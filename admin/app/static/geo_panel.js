/* Geo-blocked domains panel: search, list, JSON import/export */
(function () {
  const GEO_JSON_TYPE = "geo-blocked-domains";
  let geoDomains = [];
  let geoImportPending = null;

  function normalizeGeoDomainUi(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (!s || s.startsWith("#")) return "";
    return s;
  }

  function buildGeoDomainsJson(domains) {
    const cleaned = [...new Set(domains.map(normalizeGeoDomainUi).filter(Boolean))].sort();
    return `${JSON.stringify({ version: 1, type: GEO_JSON_TYPE, domains: cleaned }, null, 2)}\n`;
  }

  function parseGeoDomainsJson(raw) {
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Некорректный JSON: ${err.message || err}`);
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("JSON должен быть объектом");
    }
    if (data.type !== GEO_JSON_TYPE) {
      throw new Error(`type должен быть "${GEO_JSON_TYPE}"`);
    }
    if (!Array.isArray(data.domains)) {
      throw new Error("domains должен быть массивом");
    }
    return [...new Set(data.domains.map(normalizeGeoDomainUi).filter(Boolean))].sort();
  }

  function mergeGeoDomains(existing, incoming, replace = false) {
    const base = replace ? new Set() : new Set(existing.map(normalizeGeoDomainUi).filter(Boolean));
    for (const d of incoming.map(normalizeGeoDomainUi).filter(Boolean)) base.add(d);
    return [...base].sort();
  }

  function geoCountLabel(n) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    let word = "доменов";
    if (abs > 10 && abs < 20) word = "доменов";
    else if (last === 1) word = "домен";
    else if (last >= 2 && last <= 4) word = "домена";
    return `${n} ${word}`;
  }

  function highlightGeoMatch(text, query) {
    const q = (query || "").trim();
    if (!q) return escHtml(text);
    const lower = text.toLowerCase();
    const needle = q.toLowerCase();
    const idx = lower.indexOf(needle);
    if (idx < 0) return escHtml(text);
    const before = escHtml(text.slice(0, idx));
    const mid = escHtml(text.slice(idx, idx + needle.length));
    const after = escHtml(text.slice(idx + needle.length));
    return `${before}<mark>${mid}</mark>${after}`;
  }

  function renderGeoList() {
    const list = $("#geo-domain-list");
    const empty = $("#geo-empty");
    const count = $("#geo-count");
    if (!list) return;
    const q = ($("#geo-search")?.value || "").trim().toLowerCase();
    const filtered = q ? geoDomains.filter((d) => d.includes(q)) : geoDomains.slice();
    if (count) {
      count.textContent = q
        ? `${filtered.length} из ${geoDomains.length}`
        : String(geoDomains.length);
      count.title = q
        ? `Показано ${filtered.length} из ${geoCountLabel(geoDomains.length)}`
        : geoCountLabel(geoDomains.length);
    }
    list.innerHTML = filtered
      .map(
        (domain) => `<li class="geo-domain-item">
        <code>${highlightGeoMatch(domain, q)}</code>
        <button type="button" class="geo-domain-remove" data-domain="${escHtml(domain)}" title="Удалить ${escHtml(domain)}">Удалить</button>
      </li>`,
      )
      .join("");
    empty?.classList.toggle("hidden", filtered.length > 0);
    if (empty && filtered.length === 0) {
      empty.textContent = geoDomains.length === 0 ? "Список пуст" : "Ничего не найдено";
    }
    list.classList.toggle("hidden", filtered.length === 0);
    $$(".geo-domain-remove", list).forEach((btn) => {
      btn.addEventListener("click", () => {
        const domain = btn.dataset.domain || "";
        geoDomains = geoDomains.filter((d) => d !== domain);
        renderGeoList();
        setPanelStatus("geo", "Есть несохранённые изменения");
      });
    });
  }

  function addGeoDomainFromInput() {
    const input = $("#geo-add-input");
    const domain = normalizeGeoDomainUi(input?.value || "");
    if (!domain) {
      setPanelStatus("geo", "Введите домен");
      return;
    }
    if (geoDomains.includes(domain)) {
      setPanelStatus("geo", "Уже в списке");
      input.value = "";
      return;
    }
    geoDomains = mergeGeoDomains(geoDomains, [domain]);
    if (input) input.value = "";
    renderGeoList();
    setPanelStatus("geo", "Есть несохранённые изменения");
  }

  async function loadGeoList() {
    const data = await api("/api/lists/geo");
    if (!data) return;
    geoDomains = [...new Set((data.items || []).map(normalizeGeoDomainUi).filter(Boolean))].sort();
    renderGeoList();
  }

  async function saveGeoList(button) {
    await withButtonSaving(button, async () => {
      const data = await api("/api/lists/geo", {
        method: "PUT",
        body: JSON.stringify({ items: geoDomains }),
      });
      if (!data) return;
      if (data.apply) {
        setPanelStatus("geo", (data.apply.steps || []).join("; "));
      } else if (data.message) {
        setPanelStatus("geo", data.message);
      } else {
        setPanelStatus("geo", `Сохранено (${data.count})`);
      }
      await loadGeoList();
      loadStats();
    });
  }

  function downloadGeoJson() {
    const blob = new Blob([buildGeoDomainsJson(geoDomains)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "geo-blocked-domains.json";
    a.click();
    URL.revokeObjectURL(url);
    setPanelStatus("geo", `Выгружено: ${geoCountLabel(geoDomains.length)}`);
  }

  function openGeoImportModal(incoming) {
    geoImportPending = incoming;
    const summary = $("#geo-import-summary");
    if (summary) {
      summary.textContent = `В файле ${geoCountLabel(incoming.length)}. Добавить к текущему списку (${geoDomains.length}) или заменить его целиком?`;
    }
    $("#geo-import-modal")?.classList.remove("hidden");
  }

  function closeGeoImportModal() {
    geoImportPending = null;
    $("#geo-import-modal")?.classList.add("hidden");
  }

  function applyGeoImport(replace) {
    if (!geoImportPending) return;
    geoDomains = mergeGeoDomains(geoDomains, geoImportPending, replace);
    closeGeoImportModal();
    renderGeoList();
    setPanelStatus(
      "geo",
      replace ? "Список заменён из файла (не сохранено)" : "Домены из файла добавлены (не сохранено)",
    );
  }


  function bindGeoPanel() {
    $("#geo-search")?.addEventListener("input", () => renderGeoList());
    $("#geo-add-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      addGeoDomainFromInput();
    });
    $("#geo-save")?.addEventListener("click", (e) => saveGeoList(e.currentTarget));
    $("#geo-export")?.addEventListener("click", () => downloadGeoJson());
    $("#geo-import")?.addEventListener("click", () => $("#geo-import-file")?.click());
    $("#geo-import-file")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        openGeoImportModal(parseGeoDomainsJson(text));
      } catch (err) {
        setPanelStatus("geo", err.message || String(err));
      }
    });
    $$("[data-close-geo-import]").forEach((el) => {
      el.addEventListener("click", () => closeGeoImportModal());
    });
    $("#geo-import-merge")?.addEventListener("click", () => applyGeoImport(false));
    $("#geo-import-replace")?.addEventListener("click", () => applyGeoImport(true));
  }

  window.loadGeoList = loadGeoList;
  window.closeGeoImportModal = closeGeoImportModal;
  window.bindGeoPanel = bindGeoPanel;
})();
