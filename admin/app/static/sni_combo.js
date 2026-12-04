// Reality SNI combo and fancy selects. Classic globals.
// window.mountFancySelects is assigned before protocols_ui.js.

const REALITY_SNI_PRESETS = [
  { value: "www.vk.com", label: "VK · www.vk.com" },
  { value: "ya.ru", label: "Yandex · ya.ru" },
  { value: "www.yandex.ru", label: "Yandex · www.yandex.ru" },
  { value: "www.ozon.ru", label: "Ozon · www.ozon.ru" },
  { value: "www.wildberries.ru", label: "Wildberries · www.wildberries.ru" },
  { value: "www.microsoft.com", label: "Microsoft · www.microsoft.com" },
  { value: "www.apple.com", label: "Apple · www.apple.com" },
  { value: "www.samsung.com", label: "Samsung · www.samsung.com" },
  { value: "www.cloudflare.com", label: "Cloudflare · www.cloudflare.com" },
];

function closeAllSniCombos(except) {
  document.querySelectorAll(".sni-combo.is-open").forEach((el) => {
    if (except && el === except) return;
    el.classList.remove("is-open");
    const menu = el._sniMenu || el.querySelector(".sni-combo-menu");
    if (!menu) return;
    menu.classList.add("hidden");
    menu.classList.remove("sni-combo-menu--portal");
    menu.style.cssText = "";
    if (menu.parentElement !== el) el.appendChild(menu);
  });
}

function closeAllFancySelects(except) {
  document.querySelectorAll(".fancy-select.is-open").forEach((el) => {
    if (except && el === except) return;
    el.classList.remove("is-open");
    el.querySelector(".fancy-select-menu")?.classList.add("hidden");
  });
  closeAllSniCombos();
}

function sniComboFieldHtml({ inputId, value, placeholder }) {
  const val = String(value || "").trim();
  const ph = placeholder || "www.vk.com";
  const opts = REALITY_SNI_PRESETS.map((p) => {
    const sel = p.value === val ? " is-selected" : "";
    return `<button type="button" role="option" class="sni-combo-option${sel}" data-value="${escHtml(p.value)}">${escHtml(p.label)}</button>`;
  }).join("");
  return `<div class="sni-combo" data-sni-combo>
      <input type="text" id="${escHtml(inputId)}" class="sni-combo-input" value="${escHtml(val)}" placeholder="${escHtml(ph)}" autocomplete="off" spellcheck="false">
      <button type="button" class="sni-combo-toggle" aria-label="${escHtml(t("exit.sni_preset") || "SNI")}" aria-haspopup="listbox">▾</button>
      <div class="sni-combo-menu hidden" role="listbox">${opts}</div>
    </div>`;
}

function wireSniCombo(root, { destInputId, onPick } = {}) {
  const combo = root?.matches?.("[data-sni-combo]") ? root : root?.querySelector?.("[data-sni-combo]");
  if (!combo || combo.dataset.wired === "1") return combo;
  combo.dataset.wired = "1";
  const input = combo.querySelector(".sni-combo-input");
  const toggle = combo.querySelector(".sni-combo-toggle");
  const menu = combo.querySelector(".sni-combo-menu");
  if (!input || !toggle || !menu) return combo;

  const syncSelected = () => {
    const cur = (input.value || "").trim();
    menu.querySelectorAll(".sni-combo-option").forEach((btn) => {
      btn.classList.toggle("is-selected", btn.dataset.value === cur);
    });
  };

  const fillDest = (host) => {
    if (!destInputId || !host) return;
    const dest = document.getElementById(destInputId);
    if (dest) dest.value = `${host}:443`;
  };

  combo._sniMenu = menu;

  const placeMenu = () => {
    // Always portal to <body> — modal backdrop-filter clips/breaks fixed descendants.
    if (menu.parentElement !== document.body) document.body.appendChild(menu);
    menu.classList.add("sni-combo-menu--portal");
    menu.classList.remove("hidden");
    const r = combo.getBoundingClientRect();
    const width = Math.max(r.width, 220);
    const gap = 4;
    const maxH = Math.min(280, Math.floor(window.innerHeight * 0.5));
    menu.style.maxHeight = `${maxH}px`;
    // Measure after visible
    const needed = Math.min(menu.scrollHeight || maxH, maxH);
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    // Prefer up when field sits in the lower half (protocol modal).
    const openUp = spaceAbove >= Math.min(needed, 160) && (spaceBelow < needed || r.bottom > window.innerHeight * 0.55);
    const height = Math.min(needed, openUp ? spaceAbove : spaceBelow, maxH);
    let left = r.left;
    if (left + width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - width - 12);
    const top = openUp ? r.top - gap - height : r.bottom + gap;
    menu.style.position = "fixed";
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(Math.max(8, top))}px`;
    menu.style.width = `${Math.round(width)}px`;
    menu.style.maxHeight = `${Math.round(Math.max(120, height))}px`;
    menu.style.zIndex = "10000";
  };

  toggle.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const open = combo.classList.contains("is-open");
    closeAllFancySelects();
    closeAllSniCombos();
    if (!open) {
      syncSelected();
      combo.classList.add("is-open");
      requestAnimationFrame(placeMenu);
    }
  });

  window.addEventListener(
    "resize",
    () => {
      if (combo.classList.contains("is-open")) placeMenu();
    },
    { passive: true }
  );
  window.addEventListener(
    "scroll",
    () => {
      if (combo.classList.contains("is-open")) placeMenu();
    },
    { passive: true, capture: true }
  );

  menu.addEventListener("click", (e) => {
    const opt = e.target.closest(".sni-combo-option");
    if (!opt) return;
    const host = opt.dataset.value || "";
    input.value = host;
    fillDest(host);
    syncSelected();
    closeAllSniCombos();
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (typeof onPick === "function") onPick(host);
  });

  input.addEventListener("input", syncSelected);
  syncSelected();
  return combo;
}

function mountFancySelect(selectEl) {
  if (!selectEl || selectEl.dataset.fancy === "1") return;
  selectEl.dataset.fancy = "1";
  selectEl.classList.add("ui-select-native");
  const wrap = document.createElement("div");
  wrap.className = "fancy-select";
  selectEl.parentNode.insertBefore(wrap, selectEl);
  wrap.appendChild(selectEl);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fancy-select-trigger";
  btn.setAttribute("aria-haspopup", "listbox");

  const menu = document.createElement("div");
  menu.className = "fancy-select-menu hidden";
  menu.setAttribute("role", "listbox");

  wrap.appendChild(btn);
  wrap.appendChild(menu);

  const sync = () => {
    const opt = selectEl.selectedOptions[0];
    btn.innerHTML = `<span class="fancy-select-label">${escHtml(opt?.textContent || "—")}</span><span class="fancy-select-caret" aria-hidden="true">▾</span>`;
    menu.innerHTML = [...selectEl.options]
      .map(
        (o, i) =>
          `<button type="button" role="option" class="fancy-select-option${o.selected ? " is-selected" : ""}" data-idx="${i}" ${o.disabled ? "disabled" : ""}>${escHtml(o.textContent)}</button>`
      )
      .join("");
  };

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const open = wrap.classList.contains("is-open");
    closeAllFancySelects();
    if (!open) {
      sync();
      wrap.classList.add("is-open");
      menu.classList.remove("hidden");
    }
  });

  menu.addEventListener("click", (e) => {
    const optBtn = e.target.closest(".fancy-select-option");
    if (!optBtn || optBtn.disabled) return;
    const idx = Number(optBtn.dataset.idx);
    selectEl.selectedIndex = idx;
    selectEl.dispatchEvent(new Event("change", { bubbles: true }));
    sync();
    closeAllFancySelects();
  });

  selectEl.addEventListener("change", sync);
  sync();
}

function mountFancySelects(root = document) {
  root.querySelectorAll("select.ui-select").forEach(mountFancySelect);
}

document.addEventListener("DOMContentLoaded", () => {
  mountFancySelects(document);
  document.addEventListener("click", (e) => {
    if (
      e.target.closest(".fancy-select") ||
      e.target.closest(".sni-combo") ||
      e.target.closest(".sni-combo-menu")
    ) {
      return;
    }
    closeAllFancySelects();
  });
});

window.mountFancySelect = mountFancySelect;
window.mountFancySelects = mountFancySelects;
window.REALITY_SNI_PRESETS = REALITY_SNI_PRESETS;
window.sniComboFieldHtml = sniComboFieldHtml;
window.wireSniCombo = wireSniCombo;
window.closeAllSniCombos = closeAllSniCombos;
