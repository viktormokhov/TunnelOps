// Client settings payload, load, and save. Classic globals.
// loadClientsSettings must be defined before protocols_ui.js.
function collectAliasesFromTable() {
  return $$(".client-alias-input")
    .map((input) => ({
      vpn_ip: input.dataset.vpn,
      alias: input.value.trim(),
    }))
    .filter((row) => row.vpn_ip && row.alias);
}

function collectBlocksPayload() {
  return [...clientBlocksState.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, protos]) => ({
      vpn_ip,
      protocols: [...protos].sort(),
    }))
    .filter((row) => row.protocols.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectSiteBlocksPayload() {
  return [...clientSiteBlocksState.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, domains]) => ({
      vpn_ip,
      domains: [...domains].sort(),
    }))
    .filter((row) => row.domains.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectClientExitsPayload() {
  const ips = new Set([...clientExitsState.keys(), ...clientAllTrafficState]);
  return [...ips]
    .filter((vpn_ip) => !isVlessPolicyKey(vpn_ip))
    .map((vpn_ip) => {
      const exit = clientExitsState.get(vpn_ip) || "";
      const all_traffic = clientAllTrafficState.has(vpn_ip);
      if (!exit && !all_traffic) return null;
      const row = { vpn_ip, exit };
      if (all_traffic) row.all_traffic = true;
      return row;
    })
    .filter(Boolean)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectVlessPoliciesPayload() {
  const ids = new Set();
  for (const row of clientsSettings.clients || []) {
    if (row.tunnel_type === "vless" && row.client_id) ids.add(row.client_id);
  }
  for (const key of clientExitsState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of clientSiteBlocksState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of clientAllTrafficState) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of (window.clientRoutesState || new Map()).keys()) {
    if (isVlessPolicyKey(key)) ids.add(key);
  }
  for (const key of clientEnabledState.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  return [...ids]
    .map((client_id) => {
      const row = (clientsSettings.clients || []).find((c) => c.client_id === client_id);
      return {
        client_id,
        alias: row?.alias || "",
        enabled: clientEnabledState.get(client_id) !== false,
        exit: clientExitsState.get(client_id) || "",
        all_traffic: clientAllTrafficState.has(client_id),
        routes: [...(window.clientRoutesState?.get(client_id) || [])].map((r) => ({
          route: r.route || r.exit || "",
          domains: [...(r.domains || [])],
          cidrs: [...(r.cidrs || [])],
        })),
        site_blocks: [...(clientSiteBlocksState.get(client_id) || [])],
        blocks: [...(clientBlocksState.get(client_id) || [])],
      };
    })
    .sort((a, b) => a.client_id.localeCompare(b.client_id));
}

function collectRateLimitsPayload() {
  return [...clientRateLimitsState.entries()]
    .map(([vpn_ip, lim]) => {
      const row = { vpn_ip };
      if (lim.download_mbit) row.download_mbit = lim.download_mbit;
      if (lim.upload_mbit) row.upload_mbit = lim.upload_mbit;
      return row;
    })
    .filter((row) => row.download_mbit || row.upload_mbit)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

async function loadClientsSettings({ button } = {}) {
  const run = async () => {
    const data = await api("/api/clients");
    if (!data) return;
    clientsSettings = data;
    syncClientStateFromSettings();
    renderClientsTable();
    if (typeof fillAccessPolicyForm === "function") {
      fillAccessPolicyForm(data.access_policy || {
        lan_cidr: (data.lan_access || {}).cidr,
        lan_allow: (data.lan_access || {}).allow,
        peer_isolation: true,
        admin_ips: [],
      });
    }
  };
  if (button) {
    await withButtonSaving(button, run);
    return;
  }
  await run();
}

async function saveClientsSettings() {
  const button = $("#save-clients");
  const status = $("#clients-status");
  await withButtonSaving(button, async () => {
    status.textContent = t("common.saving");
    const aliases = collectAliasesFromTable();
    const blocks = collectBlocksPayload();
    const site_blocks = collectSiteBlocksPayload();
    const client_exits = collectClientExitsPayload();
    const client_routes = [];
    for (const [vpn_ip, rows] of (window.clientRoutesState || new Map()).entries()) {
      if (isVlessPolicyKey(vpn_ip)) continue;
      for (const row of rows || []) {
        client_routes.push({ ...row, vpn_ip });
      }
    }
    const vless_policies = collectVlessPoliciesPayload();
    const rate_limits = collectRateLimitsPayload();
    const data = await api("/api/clients", {
      method: "PUT",
      body: JSON.stringify({
        aliases,
        blocks,
        site_blocks,
        client_exits,
        client_routes,
        rate_limits,
        vless_policies,
      }),
    });
    if (!data) return;
    clientsSettings.clients = data.clients || clientsSettings.clients;
    clientsSettings.aliases = data.aliases || aliases;
    clientsSettings.blocks = data.blocks || blocks;
    clientsSettings.site_blocks = data.site_blocks || site_blocks;
    clientsSettings.client_exits = data.client_exits || client_exits;
    clientsSettings.client_routes = data.client_routes || client_routes;
    clientsSettings.rate_limits = data.rate_limits || rate_limits;
    syncClientStateFromSettings();
    const steps = (data.steps || []).join("; ");
    status.textContent = steps || (data.ok ? t("common.saved") : t("common.error"));
    renderClientsTable();
    loadRouting({ live: false });
  });
}
