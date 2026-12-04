// Clients table and row actions. Classic globals.
function renderClientExitSelect(vpnIp) {
  const choices = clientsSettings.route_choices || routingSettings.route_choices || [];
  const current = clientExitsState.get(vpnIp) || "";
  const defaultId = clientsSettings.default_exit || routingSettings.default_exit || "";
  const defaultLabel = routeLabel(defaultId) || defaultId || "default";
  const opts = [`${t("s.512235392c")}${escHtml(defaultLabel)}</option>`]
    .concat(choices.map((c) =>
      `<option value="${c.id}" ${current === c.id ? "selected" : ""}>${escHtml(c.label)}</option>`
    ));
  return `<select class="client-exit-select" data-vpn="${escHtml(vpnIp)}${t("s.3781c411db")}${escHtml(current ? routeLabel(current) : defaultLabel)}">${opts.join("")}</select>`;
}

function clientPolicyKey(row) {
  if (!row) return "";
  if (row.tunnel_type === "vless") return row.client_id || "";
  return row.vpn_ip || "";
}

function clientMatchesFilters(row) {
  if (clientsColFilters.amnezia.size) {
    const name = row.amnezia_name || row.display_name || "";
    if (!clientsColFilters.amnezia.has(name)) return false;
  }
  if (clientsColFilters.vpn_ip.size && !clientsColFilters.vpn_ip.has(row.vpn_ip || "")) return false;
  if (clientsColFilters.real_ip.size && !clientsColFilters.real_ip.has(row.real_ip || "")) return false;
  if (clientsColFilters.exit.size) {
    const exit = clientExitsState.get(clientPolicyKey(row)) || "";
    if (!clientsColFilters.exit.has(exit)) return false;
  }
  return true;
}
window.renderClientsTable = function renderClientsTable() {
  renderClientsHead();
  renderClientsBody();
}

function clientPolicyFlagsHtml(policyKey, { isVless = false } = {}) {
  if (!policyKey) return "";
  const flags = [];
  const blocks = clientBlocksState.get(policyKey) || new Set();
  if (blocks.size) {
    const list = [...blocks].join(", ");
    const label = isVless ? "blocks" : "nDPI";
    flags.push(`<span class="client-flag client-flag-ndpi" title="${label}: ${escHtml(list)}">${label} ${blocks.size}</span>`);
  }
  const sites = clientSiteBlocksState.get(policyKey) || [];
  if (sites.length) {
    flags.push(`${t("s.fa5acacd23")}${escHtml(sites.join(", "))}">sites ${sites.length}</span>`);
  }
  const exitId = clientExitsState.get(policyKey) || "";
  if (exitId) {
    const color = typeof exitColor === "function" ? (exitColor(exitId) || "") : "";
    const label = typeof routeLabel === "function" ? routeLabel(exitId) : exitId;
    const style = color ? ` style="--flag-color:${escHtml(color)}"` : "";
    const allTraffic = typeof clientAllTrafficState !== "undefined" && clientAllTrafficState.has(policyKey);
    flags.push(
      `<span class="client-flag client-flag-exit${allTraffic ? " is-all" : ""}"${style} title="Exit: ${escHtml(label)}${allTraffic ? t("s.d6a3b8a2b5") : ""}">${escHtml(label)}${allTraffic ? " · all" : ""}</span>`
    );
  } else if (typeof clientAllTrafficState !== "undefined" && clientAllTrafficState.has(policyKey)) {
    flags.push(t("s.1935420ffb"));
  }
  if (!isVless) {
    const { text: rateText, limited } = rateLimitSummary(policyKey);
    if (limited) {
      flags.push(`${t("s.c52cfe8fd8")}${escHtml(rateText)}</span>`);
    }
  }
  const routes = (window.clientRoutesState && window.clientRoutesState.get(policyKey)) || [];
  if (routes.length) {
    flags.push(`${t("s.591f2ab2b8")}${routes.length}">routes ${routes.length}</span>`);
  }
  if (!isVless) {
    const policy = (typeof clientsSettings !== "undefined" && clientsSettings.access_policy) || {};
    const lanFeature = !!(clientsSettings?.features?.lan_access);
    const lanAllow = new Set(policy.lan_allow || (clientsSettings.lan_access || {}).allow || []);
    if (lanFeature && lanAllow.has(policyKey)) {
      flags.push(t("s.2e6a532325"));
    }
    const adminIps = new Set(policy.admin_ips || []);
    if (adminIps.has(policyKey)) {
      flags.push(t("s.11d4079456"));
    }
  }
  if (!flags.length) return "";
  return `<span class="client-flags">${flags.join("")}</span>`;
}

function renderClientsBody() {
  const tbody = $("#clients-body");
  const rows = (clientsSettings.clients || []).filter(clientMatchesFilters);
  if (!rows.length) {
    tbody.innerHTML = t("s.6a6f34a200");
    return;
  }
  tbody.innerHTML = rows.map((row) => {
    const isWg = row.tunnel_type === "wireguard";
    const isVless = row.tunnel_type === "vless";
    const enableKey = isVless ? row.client_id : row.vpn_ip;
    const enabled = enableKey ? clientEnabledState.get(enableKey) !== false : true;
    const vlessCfg = clientProtocolCfg("vless_reality");
    const vlessOff = isVless && !vlessCfg.enabled;
    const rowClass = [
      "client-row-clickable",
      enabled ? "" : "is-disabled",
      vlessOff ? "is-proto-offline" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const amPort = clientProtocolCfg("amnezia").listen_port || "—";
    const wgPort = clientProtocolCfg("wireguard").listen_port || "—";
    const vlessPort = vlessCfg.listen_port || "—";
    const typePill = isVless
      ? `<span class="health-pill health-pill-sm tunnel-vless${vlessOff ? " is-off" : ""}" title="VLESS :${escHtml(String(vlessPort))}${vlessOff ? " · off" : ""}">VLESS${vlessOff ? " · off" : ""}</span>`
      : isWg
      ? `<span class="health-pill health-pill-sm tunnel-wg" title="WireGuard :${escHtml(String(wgPort))}">WG</span>`
      : `<span class="health-pill health-pill-sm tunnel-awg" title="AmneziaWG :${escHtml(String(amPort))}">Amnezia</span>`;
    const flags = clientPolicyFlagsHtml(enableKey, { isVless });
    const amnezia = row.amnezia_name
      ? `<span class="client-name-cell"><span class="client-name">${escHtml(row.amnezia_name)}</span>${flags}</span>`
      : `<span class="client-name-cell"><span class="muted">—</span>${flags}</span>`;
    const real = renderClientRealIpCell(row);
    const handshake = vlessOff
      ? `<span class="muted">${escHtml(t("clients.proto_off") || "протокол выключен")}</span>`
      : renderHandshakeCell(row.handshake_age_sec, row.latest_handshake_unix);
    const statusCell = enableKey
      ? `<label class="client-enabled-toggle" title="${enabled ? t("clients.is_on") : t("clients.is_off")}">
          <input type="checkbox" class="ui-toggle client-enabled-check" data-vpn="${escHtml(enableKey)}" data-tunnel="${isVless ? "vless" : ""}" ${enabled ? "checked" : ""}>
          <span class="toggle-ui"></span>
        </label>`
      : '<span class="muted">—</span>';
    const displayName = escHtml(row.display_name || row.amnezia_name || row.vpn_ip || "");
    const tunnel = escHtml(row.tunnel_type || "");
    return `<tr class="${rowClass}" data-vpn="${escHtml(row.vpn_ip || "")}" data-name="${displayName}" data-client-id="${escHtml(row.client_id || "")}" data-tunnel="${tunnel}" data-reserved="${row.reserved ? "1" : ""}${t("s.f7ab13c56a")}${amnezia}${t("s.0ae91a100a")}${typePill}</td>
      <td data-label="Handshake">${handshake}</td>
      <td data-label="VPN IP"><code class="client-vpn-ip">${row.vpn_ip || "—"}${t("s.e5440b8324")}${real}${t("s.c6fa0d6147")}${statusCell}</td>
    </tr>`;
  }).join("");

  $$(".client-alias-input", tbody).forEach((input) => {
    input.addEventListener("click", (e) => e.stopPropagation());
  });
  $$(".client-enabled-toggle", tbody).forEach((label) => {
    label.addEventListener("click", (e) => e.stopPropagation());
  });
  $$(".client-enabled-check", tbody).forEach((input) => {
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("change", (e) => {
      e.stopPropagation();
      const vpnIp = input.dataset.vpn;
      const enabled = input.checked;
      if (input.dataset.tunnel === "vless" || isVlessPolicyKey(vpnIp)) {
        clientEnabledState.set(vpnIp, enabled);
        const tr = input.closest("tr");
        tr?.classList.toggle("is-disabled", !enabled);
        // Persist with the rest of client settings (apply → auth_user reject).
        saveClientsSettings();
        return;
      }
      toggleClientEnabled(vpnIp, enabled, input);
    });
  });
  $$("tr.client-row-clickable", tbody).forEach((tr) => {
    tr.addEventListener("click", () => {
      const clientId = tr.dataset.clientId || "";
      const tunnel = tr.dataset.tunnel || "";
      const vpnIp = tr.dataset.vpn || "";
      if (!vpnIp && !(tunnel === "vless" && clientId)) return;
      openClientDetailModal(vpnIp, tr.dataset.name, {
        clientId,
        reserved: tr.dataset.reserved === "1",
        tunnelType: tunnel,
      });
    });
  });
}

async function toggleClientEnabled(vpnIp, enabled, input) {
  if (!vpnIp) return;
  const label = input?.closest(".client-enabled-toggle");
  const row = input?.closest("tr");
  const status = $("#clients-status");
  if (label) label.classList.add("is-saving");
  if (status) status.textContent = enabled ? t("clients.enabling") : t("clients.disabling");
  try {
    const data = await api(`/api/clients/${encodeURIComponent(vpnIp)}/enabled`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    if (!data) {
      if (input) input.checked = !enabled;
      if (status) status.textContent = t("common.error");
      return;
    }
    clientEnabledState.set(vpnIp, enabled);
    clientsSettings.disabled = data.disabled || [];
    if (data.clients) clientsSettings.clients = data.clients;
    if (row) row.classList.toggle("is-disabled", !enabled);
    if (label) label.title = enabled ? t("clients.is_on") : t("clients.is_off");
    if (status) status.textContent = enabled ? t("clients.enabled") : t("clients.disabled");
  } catch (err) {
    if (input) input.checked = !enabled;
    if (status) status.textContent = t("common.error");
    showError(`${t("common.could_not")}${enabled ? t("s.e6dcc2cdd6") : t("s.1f42fcc80f")}${t("clients.client_mid")}${err.message || err}`);
  } finally {
    if (label) label.classList.remove("is-saving");
  }
}
