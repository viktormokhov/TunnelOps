// Client detail modal. Classic globals.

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
  fillClientDetailAlias(alias, { isVless, row, vpnIp, clientId });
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
      clientDetailPolicyNavHtml({
        routesCount,
        blockCount,
        siteCount,
        rate,
        blockHint: t("clients.vless_blocks_hint") || "Порты/протоколы в sing-box (без nDPI на awg0)",
      }),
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
      clientDetailPolicyNavHtml({
        routesCount,
        blockCount,
        siteCount,
        rate,
        blockHint: t("blocks.ndpi"),
      }),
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

document.addEventListener("DOMContentLoaded", () => {
  $$("[data-close-client-detail-modal]").forEach((el) =>
    el.addEventListener("click", () => closeClientDetailModal())
  );
});
