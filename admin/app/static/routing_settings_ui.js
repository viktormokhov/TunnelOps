// Routing settings load/save. Classic globals. Kept out of the clients table module.
async function loadRoutingSettings(opts = {}) {
  const qs = opts.light ? "?light=1" : "";
  const data = await api(`/api/routing/settings${qs}`);
  if (!data) return;
  const prevTunnelById = Object.fromEntries(
    (routingSettings.exits || [])
      .filter((ex) => ex && ex.id && ex.tunnel_status)
      .map((ex) => [ex.id, ex.tunnel_status])
  );
  for (const ex of data.exits || []) {
    if (!ex.tunnel_status && prevTunnelById[ex.id]) ex.tunnel_status = prevTunnelById[ex.id];
  }
  const tunnelByIface = Object.fromEntries(
    (data.exits || [])
      .filter((ex) => ex.interface && ex.tunnel_status)
      .map((ex) => [ex.interface, ex.tunnel_status])
  );
  routingSettings = data;
  routingSettings.custom_exits = data.custom_exits || [];
  routingSettings.exit_colors = data.exit_colors || {};
  routingSettings.ip_cidr_routes = data.ip_cidr_routes || [];
  routingSettings.fail_closed = data.fail_closed !== false;
  const fcEl = $("#routing-fail-closed");
  if (fcEl) fcEl.checked = routingSettings.fail_closed !== false;
  rebuildRoutingExitsFromState(tunnelByIface);
  renderExitServersTable();
  renderDefaultExitOptions();
  renderDomainRouteSelect();
  renderDomainRoutesTable();
  renderIpCidrExitOptions();
  renderIpCidrRoutesTable();
  resetIpCidrRouteForm();
  if (typeof syncExitGatedNav === "function") syncExitGatedNav();
}

async function saveRoutingSettings({ button, status } = {}) {
  const btn = button || $("#save-routing");
  const st = status || $("#routing-status");
  await withButtonSaving(btn, async () => {
    const checked = $('input[name="default-exit"]:checked');
    const defaultExit = (checked && checked.value) || routingSettings.default_exit || fallbackExitId();
    const body = {
      default_exit: defaultExit,
      exit_colors: routingSettings.exit_colors || {},
      domain_routes: routingSettings.domain_routes,
      ip_cidr_routes: routingSettings.ip_cidr_routes || [],
      custom_exits: routingSettings.custom_exits || [],
      fail_closed: routingSettings.fail_closed !== false,
    };
    if (st) st.textContent = t("common.applying");
    const data = await api("/api/routing/settings", { method: "PUT", body: JSON.stringify(body) });
    if (!data) return;
    if (st) st.textContent = (data.steps || []).join("; ") || t("common.saved");
    await loadRoutingSettings();
    loadStats();
    loadRouting({ resetOffset: true, refreshFacets: true, live: true });
  });
}
