// Create-client modal and protocol picker. Classic globals.
function clientProtocolCfg(key) {
  const protos = (typeof protocolsState !== "undefined" && protocolsState)
    || clientsSettings?.protocols
    || {};
  return protos[key] || {};
}

function syncCreateClientTunnelOptions() {
  const fieldset = $("#create-client-tunnel");
  const hint = $("#create-client-hint");
  const submit = $("#create-client-submit");
  if (!fieldset) return [];
  const opts = [];
  const am = clientProtocolCfg("amnezia");
  const wg = clientProtocolCfg("wireguard");
  const vl = clientProtocolCfg("vless_reality");
  if (am.enabled) {
    const port = am.listen_port || "—";
    opts.push({ value: "amnezia", label: `${t("s.75ce4e90c5")}${port}` });
  }
  if (wg.enabled) {
    const port = wg.listen_port || "—";
    opts.push({ value: "wireguard", label: `${t("s.19bf63e732")}${port}` });
  }
  if (vl.enabled) {
    const port = vl.listen_port || "—";
    opts.push({ value: "vless", label: `VLESS :${port}` });
  }
  if (!opts.length) {
    fieldset.innerHTML = t("s.9caa5c3e90");
    if (hint) hint.textContent = t("clients.enable_proto_first");
    if (submit) submit.disabled = true;
    return [];
  }
  fieldset.innerHTML = `${t("s.e926669142")}${opts.map((o, i) => `
    <label class="create-client-tunnel-option">
      <input type="radio" name="create-client-tunnel" value="${escHtml(o.value)}"${i === 0 ? " checked" : ""}>
      <span>${escHtml(o.label)}</span>
    </label>`).join("")}
    <label class="create-client-tunnel-option create-client-share" id="create-client-share-wrap">
      <input type="checkbox" id="create-client-allow-share">
      <span>${escHtml(t("clients.allow_share"))}</span>
    </label>`;
  const syncShare = () => {
    const wrap = $("#create-client-share-wrap");
    const checked = document.querySelector('input[name="create-client-tunnel"]:checked')?.value;
    if (wrap) wrap.classList.toggle("hidden", checked !== "vless");
  };
  fieldset.querySelectorAll('input[name="create-client-tunnel"]').forEach((el) => {
    el.addEventListener("change", syncShare);
  });
  syncShare();
  if (hint) {
    hint.textContent = t("clients.ports_hint");
  }
  if (submit) submit.disabled = false;
  return opts;
}

async function refreshProtocolsForClientsUi() {
  try {
    if (typeof loadProtocolsState === "function") {
      await loadProtocolsState();
    } else {
      const data = await api("/api/settings/protocols");
      if (data && data.protocols) {
        if (typeof protocolsState !== "undefined") protocolsState = data.protocols;
      }
    }
  } catch (_) {
    /* keep whatever is in memory */
  }
  if (typeof protocolsState !== "undefined" && protocolsState && typeof clientsSettings !== "undefined") {
    clientsSettings.protocols = protocolsState;
  }
}

async function openCreateClientModal() {
  const input = $("#create-client-name");
  const err = $("#create-client-error");
  if (err) {
    err.textContent = "";
    err.classList.add("hidden");
  }
  await refreshProtocolsForClientsUi();
  const opts = syncCreateClientTunnelOptions();
  $("#create-client-modal")?.classList.remove("hidden");
  if (!opts.length) return;
  if (input) {
    input.value = "";
    input.focus();
  }
}

function closeCreateClientModal() {
  $("#create-client-modal")?.classList.add("hidden");
}

function showCreatedClientConfig(data, name) {
  clientConfigModalId = data.client_id;
  clientConfigModalName = data.client_name || name || "";
  $("#client-config-modal-title").textContent = clientConfigModalName || t("clients.config");
  $("#client-config-modal-subtitle").textContent = "";
  showClientConfigInModal(data);
  $("#client-config-modal")?.classList.remove("hidden");
}

async function createAmneziaClient() {
  const input = $("#create-client-name");
  const err = $("#create-client-error");
  const name = input?.value?.trim();
  if (err) {
    err.textContent = "";
    err.classList.add("hidden");
  }
  if (!name) {
    input?.focus();
    if (err) {
      err.textContent = t("err.client_name_required");
      err.classList.remove("hidden");
    }
    return;
  }
  const tunnelType =
    document.querySelector('input[name="create-client-tunnel"]:checked')?.value || "amnezia";
  const protos = (typeof protocolsState !== "undefined" && protocolsState)
    || clientsSettings?.protocols
    || {};
  const needKey = tunnelType === "wireguard"
    ? "wireguard"
    : tunnelType === "vless"
      ? "vless_reality"
      : "amnezia";
  if (!(protos[needKey] || {}).enabled) {
    const msg = needKey === "wireguard"
      ? t("clients.enable_wg_first_settings")
      : needKey === "vless_reality"
        ? t("clients.enable_vless_first_settings")
        : t("clients.enable_awg_first_settings");
    if (err) {
      err.textContent = msg;
      err.classList.remove("hidden");
    } else {
      alert(msg);
    }
    return;
  }
  const allowShare = tunnelType === "vless" && !!$("#create-client-allow-share")?.checked;
  const btn = $("#create-client-submit");
  await withButtonSaving(btn, async () => {
    try {
      const data = await api("/api/amnezia/clients", {
        method: "POST",
        body: JSON.stringify({
          name,
          tunnel_type: tunnelType,
          allow_share: allowShare,
        }),
      });
      if (!data?.ok) {
        const msg = data?.message || data?.error || t("clients.create_failed");
        if (err) {
          err.textContent = msg;
          err.classList.remove("hidden");
        } else {
          alert(msg);
        }
        return;
      }
      closeCreateClientModal();
      const row = {
        client_id: data.client_id || "",
        amnezia_name: data.client_name || name,
        display_name: data.client_name || name,
        vpn_ip: data.vpn_ip || "",
        alias: "",
        enabled: true,
        tunnel_type: data.tunnel_type || tunnelType,
        allow_share: !!data.allow_share,
        blocked_protocols: [],
        blocked_sites: [],
        client_routes: [],
        client_exit: "",
        client_exit_all_traffic: false,
      };
      const prev = Array.isArray(clientsSettings.clients) ? clientsSettings.clients : [];
      clientsSettings.clients = [
        row,
        ...prev.filter((r) => r.client_id !== row.client_id && (!(row.vpn_ip) || r.vpn_ip !== row.vpn_ip)),
      ];
      syncClientStateFromSettings();
      renderClientsTable();
      showCreatedClientConfig(data, name);
      const kind = data.tunnel_type === "wireguard"
        ? "WireGuard"
        : data.tunnel_type === "vless"
          ? "VLESS"
          : "Amnezia";
      const where = data.vpn_ip || data.uri || data.client_id || "";
      setPanelStatus("clients", `${t("clients.created")}${kind}: ${data.client_name} → ${where}`);
      loadClientsSettings().catch(() => {});
    } catch (e) {
      const msg = String(e?.message || e || t("clients.create_error_title"));
      if (err) {
        err.textContent = msg;
        err.classList.remove("hidden");
      } else {
        alert(msg);
      }
    }
  });
}
