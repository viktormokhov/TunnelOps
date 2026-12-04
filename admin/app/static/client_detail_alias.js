// Client detail alias fill and save. Classic globals.

function fillClientDetailAlias(alias, { isVless, row, vpnIp, clientId }) {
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
}

document.addEventListener("DOMContentLoaded", () => {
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
});
