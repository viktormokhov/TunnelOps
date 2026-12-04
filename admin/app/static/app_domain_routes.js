// Domain and IP/CIDR route editors. Classic globals.

function downloadDomainRoutesJson() {
  const rows = routingSettings.domain_routes || [];
  const payload = {
    type: "domain-routes",
    version: 1,
    routes: rows.map((r) => ({ domain: r.domain, route: r.route })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "domain-routes.json";
  a.click();
  URL.revokeObjectURL(url);
  const st = $("#domains-status");
  if (st) st.textContent = `${t("common.exported")}${rows.length}`;
}

function normalizeDomainRouteRows(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && Array.isArray(raw.routes)) list = raw.routes;
  else if (raw && Array.isArray(raw.domain_routes)) list = raw.domain_routes;
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const domain = String(item.domain || "").trim().toLowerCase().replace(/^\./, "");
    const route = String(item.route || "").trim().toLowerCase();
    if (!domain || !route || seen.has(domain)) continue;
    seen.add(domain);
    out.push({ domain, route });
  }
  out.sort((a, b) => a.domain.localeCompare(b.domain));
  return out;
}

async function importDomainRoutesFile(file) {
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const st = $("#domains-status");
    if (st) st.textContent = t("err.bad_json");
    return;
  }
  const incoming = normalizeDomainRouteRows(data);
  if (!incoming.length) {
    const st = $("#domains-status");
    if (st) st.textContent = t("ip.file_empty");
    return;
  }
  const replace = confirm(
    t("domains.import_confirm", {
      n: incoming.length,
      cur: (routingSettings.domain_routes || []).length,
    }),
  );
  if (replace) {
    routingSettings.domain_routes = incoming;
  } else {
    const map = new Map((routingSettings.domain_routes || []).map((r) => [r.domain, r.route]));
    for (const row of incoming) map.set(row.domain, row.route);
    routingSettings.domain_routes = [...map.entries()]
      .map(([domain, route]) => ({ domain, route }))
      .sort((a, b) => a.domain.localeCompare(b.domain));
  }
  renderDomainRoutesTable();
  const st = $("#domains-status");
  if (st) st.textContent = replace ? t("geo.replaced_unsaved") : t("ip.imported_unsaved");
}

$("#domain-export")?.addEventListener("click", () => downloadDomainRoutesJson());
$("#domain-import")?.addEventListener("click", () => $("#domain-import-file")?.click());
$("#domain-import-file")?.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (file) await importDomainRoutesFile(file);
});
$("#domain-route-add").addEventListener("click", () => {
  const domain = $("#domain-route-input").value.trim().toLowerCase().replace(/^\./, "");
  const route = getDomainSelectedRoute();
  if (!domain) return;
  const existing = routingSettings.domain_routes.findIndex((r) => r.domain === domain);
  if (existing >= 0) routingSettings.domain_routes[existing].route = route;
  else routingSettings.domain_routes.push({ domain, route });
  routingSettings.domain_routes.sort((a, b) => a.domain.localeCompare(b.domain));
  $("#domain-route-input").value = "";
  renderDomainRoutesTable();
});
$("#domain-add-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  $("#domain-route-add")?.click();
});
$("#domain-route-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("#domain-route-add").click();
  }
});

$("#ip-cidr-route-add").addEventListener("click", () => {
  const name = $("#ip-cidr-route-name").value.trim();
  const route = getIpCidrSelectedRoute();
  const cidrs = parseIpCidrInput($("#ip-cidr-route-cidrs").value);
  if (!name || !cidrs.length) return;
  const row = { name, route, cidrs };
  if (ipCidrRouteEditIdx != null) {
    routingSettings.ip_cidr_routes[ipCidrRouteEditIdx] = row;
  } else {
    const existing = routingSettings.ip_cidr_routes.findIndex(
      (item) => item.name.toLowerCase() === name.toLowerCase()
    );
    if (existing >= 0) routingSettings.ip_cidr_routes[existing] = row;
    else routingSettings.ip_cidr_routes.push(row);
  }
  routingSettings.ip_cidr_routes.sort((a, b) => a.name.localeCompare(b.name, uiSortLocale()));
  resetIpCidrRouteForm();
  renderIpCidrRoutesTable();
});

$("#ip-cidr-route-cancel").addEventListener("click", () => resetIpCidrRouteForm());

$("#save-routing").addEventListener("click", () => saveRoutingSettings());

const saveDomainsBtn = $("#save-domains");
if (saveDomainsBtn) {
  saveDomainsBtn.addEventListener("click", () => saveRoutingSettings({
    button: saveDomainsBtn,
    status: $("#domains-status"),
  }));
}
$("#save-ip-cidr").addEventListener("click", () => saveRoutingSettings({
  button: $("#save-ip-cidr"),
  status: $("#ip-cidr-status"),
}));
