// Protocol-block and site-block modals. Classic globals.
function renderBlockModalGrid(filter = "") {
  const grid = $("#block-protocol-grid");
  const q = filter.trim().toLowerCase();
  const catalog = clientsSettings.ndpi_catalog || [];
  const filtered = catalog.filter((p) =>
    !q || p.id.includes(q) || p.label.toLowerCase().includes(q)
  );
  if (!filtered.length) {
    grid.innerHTML = t("proto.none_found");
    return;
  }
  grid.innerHTML = filtered.map((proto) => {
    const checked = blockModalSelection.has(proto.id) ? "checked" : "";
    return `<label class="proto-toggle">
      <input type="checkbox" class="ui-toggle proto-check" data-proto="${escHtml(proto.id)}" ${checked}>
      <span class="toggle-ui"></span>
      <span class="proto-label" title="${escHtml(proto.id)}">${escHtml(proto.label)}</span>
    </label>`;
  }).join("");
  $$(".proto-check", grid).forEach((input) => {
    input.addEventListener("change", () => {
      const id = input.dataset.proto;
      if (input.checked) blockModalSelection.add(id);
      else blockModalSelection.delete(id);
      updateBlockModalCount();
      updateBlockModalAllCheckbox();
    });
  });
  updateBlockModalCount();
  updateBlockModalAllCheckbox();
}

function renderBlockPresets() {
  const box = $("#block-presets");
  const catalog = clientsSettings.block_catalog || [];
  if (!catalog.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = t("s.b7dfe1ba71") + catalog.map((cat) =>
    `<button type="button" class="preset-chip" data-category="${escHtml(cat.id)}" title="${escHtml(cat.hint || "")}">${escHtml(cat.label)}</button>`
  ).join("");
  $$(".preset-chip", box).forEach((btn) => {
    btn.addEventListener("click", () => {
      const proto = CATEGORY_TO_NDPI[btn.dataset.category];
      if (proto) {
        blockModalSelection.add(proto);
        renderBlockModalGrid($("#block-modal-search").value);
      }
    });
  });
}

function updateBlockModalCount() {
  $("#block-modal-count").textContent = `${t("common.selected")}${blockModalSelection.size}`;
}

function updateBlockModalAllCheckbox() {
  const input = $("#block-modal-all");
  if (!input) return;
  const catalog = clientsSettings.ndpi_catalog || [];
  const total = catalog.length;
  const selected = catalog.filter((p) => blockModalSelection.has(p.id)).length;
  input.checked = total > 0 && selected === total;
  input.indeterminate = selected > 0 && selected < total;
}

function toggleBlockModalAll(checked) {
  const catalog = clientsSettings.ndpi_catalog || [];
  if (checked) {
    for (const proto of catalog) blockModalSelection.add(proto.id);
  } else {
    blockModalSelection.clear();
  }
  renderBlockModalGrid($("#block-modal-search")?.value || "");
}

function openBlockModal(vpnIp, name) {
  blockModalVpn = vpnIp;
  blockModalSelection = new Set(clientBlocksState.get(vpnIp) || []);
  $("#block-modal-title").textContent = t("blocks.title");
  $("#block-modal-subtitle").textContent = vpnIp ? `${name} · ${vpnIp}` : String(name || "");
  $("#block-modal-search").value = "";
  renderBlockPresets();
  renderBlockModalGrid();
  $("#block-modal").classList.remove("hidden");
}

function closeBlockModal() {
  $("#block-modal").classList.add("hidden");
  blockModalVpn = null;
}

function applyBlockModal() {
  if (blockModalVpn) {
    clientBlocksState.set(blockModalVpn, new Set(blockModalSelection));
    renderClientsTable();
  }
  closeBlockModal();
}

function normalizeSiteDomainInput(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s.startsWith("#") || /\s|\/|:/.test(s)) return null;
  const suffix = s.startsWith(".");
  const host = s.replace(/^\.+/, "");
  if (!host || !/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(host)) {
    return null;
  }
  return suffix ? `.${host}` : host;
}

function renderSiteBlockList() {
  const list = $("#site-block-list");
  const count = $("#site-block-modal-count");
  if (!list) return;
  if (!siteBlockModalList.length) {
    list.innerHTML = t("common.list_empty_li");
  } else {
    list.innerHTML = siteBlockModalList.map((dom, idx) =>
      `<li class="site-block-item">
        <code title="${dom.startsWith(".") ? t("s.949b2da14e") : t("s.eaf20501da")}">${escHtml(dom)}</code>
        <button type="button" class="site-block-remove" data-idx="${idx}${t("s.aaab5a526f")}`
    ).join("");
    $$(".site-block-remove", list).forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.idx);
        siteBlockModalList = siteBlockModalList.filter((_, i) => i !== idx);
        renderSiteBlockList();
      });
    });
  }
  if (count) count.textContent = `${t("geo.count_prefix")}${siteBlockModalList.length}`;
}

function addSiteBlockDomain() {
  const input = $("#site-block-input");
  const dom = normalizeSiteDomainInput(input?.value || "");
  if (!dom) {
    showError(t("err.bad_domain_example"));
    return;
  }
  if (siteBlockModalList.includes(dom)) {
    input.value = "";
    return;
  }
  siteBlockModalList = [...siteBlockModalList, dom].sort();
  if (input) input.value = "";
  renderSiteBlockList();
}

function openSiteBlockModal(vpnIp, name) {
  siteBlockModalVpn = vpnIp;
  siteBlockModalList = [...(clientSiteBlocksState.get(vpnIp) || [])].sort();
  $("#site-block-modal-title").textContent = t("blocks.site_title");
  $("#site-block-modal-subtitle").textContent = `${name} · ${vpnIp}`;
  const input = $("#site-block-input");
  if (input) input.value = "";
  renderSiteBlockList();
  $("#site-block-modal").classList.remove("hidden");
}

function closeSiteBlockModal() {
  $("#site-block-modal")?.classList.add("hidden");
  siteBlockModalVpn = null;
  siteBlockModalList = [];
}

function applySiteBlockModal() {
  if (siteBlockModalVpn) {
    clientSiteBlocksState.set(siteBlockModalVpn, [...siteBlockModalList]);
    renderClientsTable();
  }
  closeSiteBlockModal();
}
