// Open, reissue, and delete a client config. Classic globals.
function resetClientConfigModalLoading() {
  clientConfigModalData = null;
  renderClientConfigQr(null);
  $("#client-config-unavailable")?.classList.add("hidden");
  $("#client-config-available")?.classList.add("hidden");
  const textarea = $("#client-config-text");
  if (textarea) {
    textarea.classList.add("hidden");
    textarea.value = "";
  }
  const copyBtn = $("#client-config-copy");
  if (copyBtn) copyBtn.disabled = true;
}

async function openClientConfigModal(clientId, name) {
  clientConfigModalId = clientId;
  clientConfigModalName = name || "";
  $("#client-config-modal-title").textContent = name || t("clients.config");
  $("#client-config-modal-subtitle").textContent = t("config.loading");
  resetClientConfigModalLoading();
  $("#client-config-modal").classList.remove("hidden");
  try {
    const data = await api("/api/amnezia/clients/config", {
      method: "POST",
      body: JSON.stringify({ client_id: clientId }),
    });
    if (data?.ok === false && data.error === "no_stored_key") {
      $("#client-config-modal-subtitle").textContent = "";
      showClientConfigInModal(null);
      return;
    }
    $("#client-config-modal-subtitle").textContent = "";
    showClientConfigInModal(data);
  } catch (err) {
    closeClientConfigModal();
    alert(`${t("config.load_error")}${err.message}`);
  }
}

async function reissueClientConfig() {
  if (!clientConfigModalId) return;
  const name = clientConfigModalName || t("common.client_lower");
  if (!confirm(`${t("clients.reissue_prefix")}${name}${t("clients.reissue_suffix")}`)) {
    return;
  }
  const btn = $("#client-config-reissue");
  await withButtonSaving(btn, async () => {
    const data = await api("/api/amnezia/clients/reissue", {
      method: "POST",
      body: JSON.stringify({ client_id: clientConfigModalId }),
    });
    clientConfigModalId = data.client_id;
    showClientConfigInModal(data);
    await loadClientsSettings();
    const who = data.vpn_ip || data.client_id || data.uuid || "";
    setPanelStatus("clients", `${t("config.reissued")}${data.client_name}${who ? ` → ${who}` : ""}`);
  });
}

async function deleteAmneziaClient(button, clientId, name) {
  if (!clientId) return;
  const label = name || clientId.slice(0, 12);
  const row = (clientsSettings.clients || []).find((r) => r.client_id === clientId);
  const isVless = row?.tunnel_type === "vless";
  const suffix = isVless
    ? t("clients.delete_vless_suffix") || "» (VLESS)?\nURI перестанет работать, клиент будет удалён."
    : t("clients.delete_amnezia_suffix");
  if (!window.confirm(`${t("clients.delete_prefix")}${label}${suffix}`)) return;
  await withButtonSaving(button, async () => {
    try {
      const data = await api("/api/amnezia/clients/delete", {
        method: "POST",
        body: JSON.stringify({ client_id: clientId }),
      });
      if (!data?.ok) {
        throw new Error(data?.error || data?.message || t("clients.delete_not_confirmed"));
      }
      const vpnIp = (data.vpn_ip || "").trim();
      clientsSettings.clients = (clientsSettings.clients || []).filter((row) => {
        if (row.client_id && row.client_id === clientId) return false;
        if (vpnIp && row.vpn_ip === vpnIp) return false;
        return true;
      });
      if (vpnIp && window.clientRoutesState) window.clientRoutesState.delete(vpnIp);
      syncClientStateFromSettings();
      renderClientsTable();
      if (typeof closeClientDetailModal === "function") closeClientDetailModal();
      if (typeof closeClientConfigModal === "function") closeClientConfigModal();
      setPanelStatus("clients", `${t("clients.deleted")}${label}${vpnIp ? ` (${vpnIp})` : ""}`, { ok: true });
      loadClientsSettings().catch(() => {});
    } catch (err) {
      setButtonSaving(button, false);
      alert(`${t("clients.delete_failed")}${err.message}`);
    }
  });
}
