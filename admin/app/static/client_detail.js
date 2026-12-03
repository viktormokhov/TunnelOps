/* Client detail modal + LLM settings + fancy selects */

const CD_ICO = {
  routes:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.25"/><circle cx="6" cy="18" r="2.25"/><circle cx="18" cy="12" r="2.25"/><path d="M8.3 7.3 15.4 11.1M8.3 16.7 15.4 12.9"/></svg>',
  block:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M7.2 7.2 16.8 16.8"/></svg>',
  sites:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5a4 4 0 0 1 0-5.7l1.8-1.8a4 4 0 0 1 5.7 5.7l-.9.9"/><path d="M14.5 9.5a4 4 0 0 1 0 5.7l-1.8 1.8a4 4 0 1 1-5.7-5.7l.9-.9"/></svg>',
  rate:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M12 13V9.5M12 4.5v1.2M9.5 5.3l.7 1.1M14.5 5.3l-.7 1.1"/></svg>',
  top:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V11M10.5 19V7M16 19v-5M21 19H3"/></svg>',
  dest:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a14 14 0 0 1 0 16M12 4a14 14 0 0 0 0 16"/></svg>',
  cfg:
    '<svg class="cd-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="16" rx="2"/><path d="M9 9h6M9 12.5h6M9 16h4"/></svg>',
};

function cdNavItem({ id, icon, label, hint, badge, badgeClass, extraClass }) {
  const badgeHtml =
    badge == null
      ? ""
      : `<span class="cd-nav-badge${badgeClass ? ` ${badgeClass}` : ""}">${badge}</span>`;
  return `<button type="button" class="cd-nav-item${extraClass ? ` ${extraClass}` : ""}" id="${id}">
    <span class="cd-nav-ico" aria-hidden="true">${icon}</span>
    <span class="cd-nav-main">
      <span class="cd-nav-label">${label}</span>
      ${hint ? `<span class="cd-nav-hint">${hint}</span>` : ""}
    </span>
    ${badgeHtml}
  </button>`;
}

function cdGroup(title, items) {
  return `<div class="cd-nav-group">
    <h4 class="client-detail-section-title">${title}</h4>
    <div class="client-detail-nav">${items.filter(Boolean).join("")}</div>
  </div>`;
}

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

function openClientDetailModal(vpnIp, name, opts = {}) {
  const title = $("#client-detail-title");
  const meta = $("#client-detail-meta");
  const alias = $("#client-detail-alias");
  const exitSel = $("#client-detail-exit");
  const actions = $("#client-detail-actions");
  const danger = $("#client-detail-danger");
  if (!title || !actions) return;
  const clientId = opts.clientId || "";
  const row =
    (clientsSettings.clients || []).find((c) => clientId && c.client_id === clientId) ||
    (clientsSettings.clients || []).find((c) => vpnIp && c.vpn_ip === vpnIp) ||
    null;
  const isVless = opts.tunnelType === "vless" || row?.tunnel_type === "vless" || (!vpnIp && !!clientId);
  if (isVless && !vpnIp && row?.vpn_ip) vpnIp = row.vpn_ip;
  const vlessCfg =
    typeof clientProtocolCfg === "function" ? clientProtocolCfg("vless_reality") : {};
  const vlessOff = isVless && !vlessCfg.enabled;
  const card = $("#client-detail-modal")?.querySelector(".client-detail-card");
  card?.classList.toggle("is-vless", isVless);
  card?.classList.toggle("is-proto-offline", vlessOff);

  const display = name || row?.amnezia_name || row?.display_name || vpnIp || clientId;
  title.textContent = display;
  if (meta) {
    if (isVless) {
      const port = vlessCfg.listen_port || "—";
      const host = vlessCfg.endpoint_host || "";
      const share = row?.allow_share
        ? t("clients.share_on") || "шаринг включён"
        : t("clients.share_off") || "1 устройство";
      const status = vlessOff
        ? `<span class="cd-lan-badge is-danger">${escHtml(t("clients.proto_off") || "протокол выключен")}</span>`
        : `<span class="cd-lan-badge">VLESS :${escHtml(String(port))}</span>`;
      meta.innerHTML =
        `<div class="cd-meta-stack">` +
        `<div class="cd-meta-ip">${escHtml(host ? `${host}:${port}` : `VLESS :${port}`)}</div>` +
        `<div class="cd-meta-line">${status}<span class="cd-lan-desc">${escHtml(share)}</span></div>` +
        `</div>`;
    } else {
      const policy = clientsSettings.access_policy || {};
      const lan = clientsSettings.lan_access || {};
      const lanFeature = !!(clientsSettings?.features?.lan_access);
      const allow = new Set(policy.lan_allow || lan.allow || []);
      const admins = new Set(policy.admin_ips || []);
      const cidr = policy.lan_cidr || lan.cidr || "";
      const badges = [];
      if (lanFeature && vpnIp && allow.has(vpnIp)) {
        const tip = cidr ? `${t("clients.lan_access_sp")}${cidr}` : t("clients.lan_access_short");
        badges.push(
          `<div class="cd-meta-line" title="${escHtml(tip)}">` +
          `<span class="cd-lan-badge">LAN</span>` +
          `<span class="cd-lan-desc">${escHtml(tip)}</span></div>`
        );
      }
      if (vpnIp && admins.has(vpnIp)) {
        badges.push(
          t("s.b3e548f894") +
          `<span class="cd-lan-badge">admin</span>` +
          t("s.8426fb63b4")
        );
      }
      if (badges.length) {
        meta.innerHTML =
          `<div class="cd-meta-stack"><div class="cd-meta-ip">${escHtml(vpnIp || "")}</div>${badges.join("")}</div>`;
      } else {
        meta.textContent = vpnIp || "";
      }
    }
  }
  if (alias) {
    if (isVless) {
      alias.value = row?.alias || "";
      alias.dataset.vpn = "";
      alias.dataset.clientId = clientId || "";
      alias.disabled = false;
    } else {
      alias.value = vpnIp
        ? (clientsSettings.clients || []).find((c) => c.vpn_ip === vpnIp)?.alias || ""
        : "";
      alias.dataset.vpn = vpnIp || "";
      delete alias.dataset.clientId;
      alias.disabled = false;
    }
  }
  if (exitSel) {
    const tmp = document.createElement("div");
    tmp.innerHTML = renderClientExitSelect(vpnIp);
    const src = tmp.querySelector("select");
    exitSel.innerHTML = src ? src.innerHTML : '<option value="">—</option>';
    exitSel.value = clientExitsState.get(vpnIp) || src?.value || "";
    exitSel.onchange = () => {
      clientExitsState.set(vpnIp, exitSel.value);
      renderClientsTable();
    };
    if (exitSel.closest(".fancy-select")) {
      exitSel.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      mountFancySelect(exitSel);
    }
  }
  const allTraffic = $("#client-detail-all-traffic");
  if (allTraffic) {
    allTraffic.checked = !!(typeof clientAllTrafficState !== "undefined" && clientAllTrafficState.has(vpnIp));
    allTraffic.onchange = () => {
      if (typeof clientAllTrafficState === "undefined") return;
      if (allTraffic.checked) clientAllTrafficState.add(vpnIp);
      else clientAllTrafficState.delete(vpnIp);
      renderClientsTable();
    };
  }
  const policy = clientsSettings.access_policy || {};
  const lanFeature = !!(clientsSettings?.features?.lan_access);
  const lanAllow = new Set((policy.lan_allow || (clientsSettings.lan_access || {}).allow) || []);
  const adminIps = new Set(policy.admin_ips || []);
  const lanToggle = $("#client-detail-lan-access");
  if (lanToggle) {
    const lanWrap = lanToggle.closest("label");
    if (lanWrap) lanWrap.classList.toggle("hidden", !lanFeature);
    lanToggle.checked = lanFeature && lanAllow.has(vpnIp);
    lanToggle.onchange = async () => {
      if (!lanFeature) return;
      const enabled = !!lanToggle.checked;
      const data = await api(`/api/clients/${encodeURIComponent(vpnIp)}/lan-access`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      if (!data) {
        lanToggle.checked = !enabled;
        return;
      }
      if (data.policy) clientsSettings.access_policy = data.policy;
      if (data.lan_access) clientsSettings.lan_access = data.lan_access;
      else if (data.policy) {
        clientsSettings.lan_access = { cidr: data.policy.lan_cidr, allow: data.policy.lan_allow };
      }
      openClientDetailModal(vpnIp, name, opts);
      renderClientsTable();
      toast(enabled ? t("clients.lan_on") : t("clients.lan_off"), "ok");
    };
  }
  const adminToggle = $("#client-detail-admin-access");
  if (adminToggle) {
    adminToggle.checked = adminIps.has(vpnIp);
    adminToggle.onchange = async () => {
      const enabled = !!adminToggle.checked;
      const data = await api(`/api/clients/${encodeURIComponent(vpnIp)}/admin-access`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      if (!data) {
        adminToggle.checked = !enabled;
        return;
      }
      if (data.policy) clientsSettings.access_policy = data.policy;
      openClientDetailModal(vpnIp, name, opts);
      renderClientsTable();
      toast(enabled ? t("clients.admin_on") : t("clients.admin_off"), "ok");
    };
  }

  const reserved = !!opts.reserved;

  const policyKey = isVless ? clientId : vpnIp;

  if (isVless) {
    // Reuse Amnezia exit/routes/sites UI, keyed by client_id (auth_user). No nDPI/rate/LAN.
    if (alias) alias.disabled = true;
    if (exitSel && policyKey) {
      const tmp = document.createElement("div");
      tmp.innerHTML = renderClientExitSelect(policyKey);
      const src = tmp.querySelector("select");
      exitSel.innerHTML = src ? src.innerHTML : '<option value="">—</option>';
      exitSel.value = clientExitsState.get(policyKey) || src?.value || "";
      exitSel.disabled = false;
      exitSel.onchange = () => {
        clientExitsState.set(policyKey, exitSel.value);
        renderClientsTable();
      };
      if (exitSel.closest(".fancy-select")) {
        exitSel.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        mountFancySelect(exitSel);
      }
    }
    const allTraffic = $("#client-detail-all-traffic");
    if (allTraffic && policyKey) {
      allTraffic.checked = clientAllTrafficState.has(policyKey);
      allTraffic.onchange = () => {
        if (allTraffic.checked) clientAllTrafficState.add(policyKey);
        else clientAllTrafficState.delete(policyKey);
        renderClientsTable();
      };
    }
    card?.classList.add("is-vless-policy");
    card?.classList.remove("is-vless"); // show exit / all-traffic; keep LAN hidden via CSS

    const siteCount = (clientSiteBlocksState.get(policyKey) || []).length;
    const blockCount = (clientBlocksState.get(policyKey) || new Set()).size;
    const routesCount = (window.clientRoutesState?.get(policyKey) || []).length;
    const rate = rateLimitSummary(vpnIp || policyKey);
    const cfgHint = vlessOff
      ? t("clients.vless_cfg_off_hint") || "Протокол выключен — URI не подключится, пока VLESS снова не включат"
      : t("config.link_qr");
    actions.innerHTML = [
      cdGroup(t("common.policy"), [
        cdNavItem({
          id: "cd-routes",
          icon: CD_ICO.routes,
          label: t("nav.routes"),
          hint: t("clients.domains_presets"),
          badge: String(routesCount),
          badgeClass: routesCount ? "has-value" : "",
        }),
        cdNavItem({
          id: "cd-block",
          icon: CD_ICO.block,
          label: t("blocks.title"),
          hint: t("clients.vless_blocks_hint") || "Порты/протоколы в sing-box (без nDPI на awg0)",
          badge: String(blockCount),
          badgeClass: blockCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-sites",
          icon: CD_ICO.sites,
          label: t("common.sites"),
          hint: t("blocks.domain_list"),
          badge: String(siteCount),
          badgeClass: siteCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-rate",
          icon: CD_ICO.rate,
          label: t("common.limit"),
          hint: rate.limited ? `${rate.text} Mbit/s` : t("clients.no_limit"),
          badge: rate.text,
          badgeClass: rate.limited ? "has-value is-accent" : "",
          extraClass: `rate-limit-open-btn${rate.limited ? " is-limited" : ""}`,
        }),
      ]),
      cdGroup(t("nav.overview"), [
        cdNavItem({
          id: "cd-top",
          icon: CD_ICO.top,
          label: t("clients.top_sites"),
          hint: t("traffic.by_amount"),
        }),
        cdNavItem({
          id: "cd-dest",
          icon: CD_ICO.dest,
          label: t("common.addresses"),
          hint: t("clients.dest_history"),
        }),
      ]),
      cdGroup(t("common.access"), [
        clientId
          ? cdNavItem({
              id: "cd-cfg",
              icon: CD_ICO.cfg,
              label: t("common.config"),
              hint: cfgHint,
              badge: vlessOff ? "!" : null,
              badgeClass: vlessOff ? "has-value is-warn" : "",
            })
          : "",
      ]),
    ]
      .filter(Boolean)
      .join("");
  } else {
    const blockCount = (clientBlocksState.get(vpnIp) || new Set()).size;
    const siteCount = (clientSiteBlocksState.get(vpnIp) || []).length;
    const routesCount = (window.clientRoutesState?.get(vpnIp) || []).length;
    const rate = rateLimitSummary(vpnIp);

    actions.innerHTML = [
      cdGroup(t("common.policy"), [
        cdNavItem({
          id: "cd-routes",
          icon: CD_ICO.routes,
          label: t("nav.routes"),
          hint: t("clients.domains_presets"),
          badge: String(routesCount),
          badgeClass: routesCount ? "has-value" : "",
        }),
        cdNavItem({
          id: "cd-block",
          icon: CD_ICO.block,
          label: t("blocks.title"),
          hint: t("blocks.ndpi"),
          badge: String(blockCount),
          badgeClass: blockCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-sites",
          icon: CD_ICO.sites,
          label: t("common.sites"),
          hint: t("blocks.domain_list"),
          badge: String(siteCount),
          badgeClass: siteCount ? "has-value is-warn" : "",
        }),
        cdNavItem({
          id: "cd-rate",
          icon: CD_ICO.rate,
          label: t("common.limit"),
          hint: rate.limited ? `${rate.text} Mbit/s` : t("clients.no_limit"),
          badge: rate.text,
          badgeClass: rate.limited ? "has-value is-accent" : "",
          extraClass: `rate-limit-open-btn${rate.limited ? " is-limited" : ""}`,
        }),
      ]),
      cdGroup(t("nav.overview"), [
        cdNavItem({
          id: "cd-top",
          icon: CD_ICO.top,
          label: t("clients.top_sites"),
          hint: t("traffic.by_amount"),
        }),
        cdNavItem({
          id: "cd-dest",
          icon: CD_ICO.dest,
          label: t("common.addresses"),
          hint: t("clients.dest_history"),
        }),
      ]),
      clientId
        ? cdGroup(t("common.access"), [
            cdNavItem({
              id: "cd-cfg",
              icon: CD_ICO.cfg,
              label: t("common.config"),
              hint: t("config.link_qr"),
            }),
          ])
        : "",
    ]
      .filter(Boolean)
      .join("");
  }

  if (danger) {
    danger.innerHTML =
      clientId && !reserved
        ? t("s.dbd503de5a")
        : "";
  }

  const rateBtn = $("#cd-rate");
  if (rateBtn) {
    rateBtn.dataset.vpn = vpnIp;
    rateBtn.dataset.name = display;
  }

  $("#cd-routes")?.addEventListener("click", () => openClientRoutesModal(policyKey || vpnIp, display));
  $("#cd-block")?.addEventListener("click", () => openBlockModal(policyKey || vpnIp, display));
  $("#cd-sites")?.addEventListener("click", () => openSiteBlockModal(policyKey || vpnIp, display));
  $("#cd-rate")?.addEventListener("click", () => {
    const key = vpnIp || policyKey;
    if (!key) return;
    openRateLimitModal(key, display);
  });
  $("#cd-top")?.addEventListener("click", () => openSitesModal(policyKey || vpnIp, display));
  $("#cd-dest")?.addEventListener("click", () => {
    const key = vpnIp || policyKey;
    if (!key) return;
    openDestModal(key, display);
  });
  $("#cd-cfg")?.addEventListener("click", () => openClientConfigModal(clientId, display));
  $("#cd-del")?.addEventListener("click", (e) => deleteAmneziaClient(e.currentTarget, clientId, display));
  $("#client-detail-modal")?.classList.remove("hidden");
}

function closeClientDetailModal() {
  closeAllFancySelects();
  const card = $("#client-detail-modal")?.querySelector(".client-detail-card");
  card?.classList.remove("is-vless", "is-vless-policy", "is-proto-offline");
  const alias = $("#client-detail-alias");
  if (alias) alias.disabled = false;
  const exitSel = $("#client-detail-exit");
  if (exitSel) exitSel.disabled = false;
  $("#client-detail-modal")?.classList.add("hidden");
}

async function loadLlmSettings() {
  try {
    const data = await api("/api/settings/llm");
    if ($("#llm-api-base")) $("#llm-api-base").value = data.api_base || "";
    if ($("#llm-model")) $("#llm-model").value = data.model || "";
    if ($("#llm-key-hint")) {
      $("#llm-key-hint").textContent = data.api_key_configured
        ? t("llm.key_set")
        : t("llm.key_missing");
    }
  } catch (err) {
    if ($("#llm-settings-status")) $("#llm-settings-status").textContent = err.message || String(err);
  }
}


async function testLlmSettings() {
  const btn = $("#llm-settings-test");
  const status = $("#llm-settings-status");
  if (btn) btn.disabled = true;
  if (status) status.textContent = t("llm.checking");
  try {
    await saveLlmSettings();
    const data = await api("/api/settings/llm/test", { method: "POST", body: "{}" });
    if (!data) return;
    if (status) {
      status.textContent = data.ok
        ? ("OK · " + String(data.sample || "").replace(/\s+/g, " ").slice(0, 80))
        : (t("common.error_mid") + (data.error || "unknown"));
    }
  } catch (err) {
    if (status) status.textContent = err?.message || String(err);
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function saveLlmSettings(ev) {
  ev?.preventDefault?.();
  const st = $("#llm-settings-status");
  const keyInput = $("#llm-api-key");
  const body = {
    api_base: $("#llm-api-base")?.value || "",
    model: $("#llm-model")?.value || "",
  };
  if (keyInput && keyInput.value.trim()) body.api_key = keyInput.value.trim();
  try {
    if (st) st.textContent = t("common.saving_alt");
    const data = await api("/api/settings/llm", { method: "PUT", body: JSON.stringify(body) });
    if (keyInput) keyInput.value = "";
    if (st) st.textContent = t("common.saved");
    if ($("#llm-key-hint")) {
      $("#llm-key-hint").textContent = data.api_key_configured
        ? t("llm.key_set")
        : t("llm.key_missing");
    }
  } catch (err) {
    if (st) st.textContent = err.message || String(err);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $$("[data-close-client-detail-modal]").forEach((el) =>
    el.addEventListener("click", () => closeClientDetailModal())
  );
  $("#client-detail-done")?.addEventListener("click", () => {
    const alias = $("#client-detail-alias");
    if (alias?.dataset.clientId) {
      const row = (clientsSettings.clients || []).find((c) => c.client_id === alias.dataset.clientId);
      if (row) {
        row.alias = alias.value.trim();
        row.display_name = row.alias || row.amnezia_name || row.client_id;
      }
      if (typeof saveClientsSettings === "function") saveClientsSettings();
    } else if (alias?.dataset.vpn) {
      const inp = document.querySelector(`.client-alias-input[data-vpn="${CSS.escape(alias.dataset.vpn)}"]`);
      if (inp) inp.value = alias.value;
      const row = (clientsSettings.clients || []).find((c) => c.vpn_ip === alias.dataset.vpn);
      if (row) row.alias = alias.value;
    }
    closeClientDetailModal();
  });
  $("#llm-settings-form")?.addEventListener("submit", saveLlmSettings);
  $("#llm-settings-test")?.addEventListener("click", testLlmSettings);
  if ($("#llm-settings-form")) loadLlmSettings();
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
