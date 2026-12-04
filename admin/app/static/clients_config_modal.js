// Config modal: QR, format, Reality fields, copy. Classic globals.
// clientConfigQrChunkIndex is read by app.js; this script must load before app.js.
let clientConfigQrChunkIndex = 0;

function getClientConfigQrCodes(data) {
  if (Array.isArray(data?.qr_codes) && data.qr_codes.length) {
    return data.qr_codes;
  }
  if (data?.qr_png) {
    return [{ index: 0, total: 1, png: data.qr_png }];
  }
  return [];
}

function renderClientConfigQr(data) {
  const wrap = $("#client-config-qr-wrap");
  const qr = $("#client-config-qr");
  const nav = $("#client-config-qr-nav");
  const page = $("#client-config-qr-page");
  const codes = getClientConfigQrCodes(data);
  if (!codes.length) {
    wrap?.classList.add("hidden");
    nav?.classList.add("hidden");
    if (qr) qr.innerHTML = "";
    return;
  }
  if (clientConfigQrChunkIndex >= codes.length) {
    clientConfigQrChunkIndex = 0;
  }
  const current = codes[clientConfigQrChunkIndex] || codes[0];
  const total = current.total || codes.length;
  wrap?.classList.remove("hidden");
  wrap?.classList.remove("is-qr-collapsed");
  if (qr) {
    qr.innerHTML = `<img src="data:image/png;base64,${current.png}" alt="QR Amnezia ${current.index + 1}/${total}" width="320" height="320" decoding="async">`;
    qr.classList.remove("is-collapsed");
  }
  if (total > 1) {
    nav?.classList.remove("hidden");
    if (page) page.textContent = `QR ${current.index + 1}${t("common.of")}${total}`;
    $("#client-config-qr-prev")?.toggleAttribute("disabled", current.index <= 0);
    $("#client-config-qr-next")?.toggleAttribute("disabled", current.index >= total - 1);
  } else {
    nav?.classList.add("hidden");
  }
}

function updateClientConfigRealityPanel(data) {
  const wrap = $("#client-config-reality-wrap");
  if (!wrap) return;
  const isVless = data?.tunnel_type === "vless";
  wrap.classList.toggle("hidden", !isVless);
  if (!isVless) return;
  const sni = String(data?.server_name || "www.vk.com");
  const dest = String(data?.dest || `${sni}:443`);
  const host = $("#client-config-sni-combo");
  if (host && typeof sniComboFieldHtml === "function") {
    host.innerHTML = sniComboFieldHtml({
      inputId: "client-config-server-name",
      value: sni,
      placeholder: "www.vk.com",
    });
    if (typeof wireSniCombo === "function") {
      wireSniCombo(host, { destInputId: "client-config-dest" });
    }
  } else {
    const sniInput = $("#client-config-server-name");
    if (sniInput) sniInput.value = sni;
  }
  const destInput = $("#client-config-dest");
  if (destInput) destInput.value = dest;
  const status = $("#client-config-reality-status");
  if (status) status.textContent = "";
}

function updateClientConfigMeta(data) {
  const ipEl = $("#client-config-meta-ip");
  const keyEl = $("#client-config-meta-key");
  if (ipEl) {
    ipEl.textContent =
      data?.vpn_ip ||
      (data?.tunnel_type === "vless" ? `${data?.endpoint_host || "—"}:${data?.listen_port || ""}` : "—");
  }
  if (keyEl) {
    const key =
      data?.public_key ||
      data?.client_public_key ||
      data?.pubkey ||
      "";
    const sid = data?.short_id ? ` · sid ${data.short_id}` : "";
    keyEl.textContent = key ? `${key}${sid}` : "—";
    keyEl.title = key ? `${key}${sid}` : "";
  }
  updateClientConfigRealityPanel(data);
}

async function saveClientConfigReality() {
  if (!clientConfigModalId || clientConfigModalData?.tunnel_type !== "vless") return;
  const status = $("#client-config-reality-status");
  const saveBtn = $("#client-config-reality-save");
  const serverName = ($("#client-config-server-name")?.value || "").trim();
  let dest = ($("#client-config-dest")?.value || "").trim();
  if (!serverName) {
    if (status) status.textContent = t("err.reality_sni")?.replace("{name}", "") || "SNI required";
    return;
  }
  if (!dest) dest = `${serverName}:443`;
  if (status) status.textContent = t("common.applying") || "…";
  if (saveBtn) saveBtn.disabled = true;
  try {
    const data = await api("/api/settings/protocols", {
      method: "PUT",
      body: JSON.stringify({
        vless_reality: { server_name: serverName, dest },
      }),
    });
    if (typeof protocolsState !== "undefined" && data?.protocols) {
      protocolsState = data.protocols;
    }
    if (typeof clientsSettings !== "undefined" && data?.protocols) {
      clientsSettings.protocols = data.protocols;
    }
    if (data?.job_id) {
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 700));
        const job = await api(`/api/settings/protocols/jobs/${encodeURIComponent(data.job_id)}`);
        if (!job || job.status === "running" || job.status === "pending") continue;
        if (job.status === "error") {
          throw new Error(t("proto.apply_failed") || "apply failed");
        }
        break;
      }
    }
    const refreshed = await api("/api/amnezia/clients/config", {
      method: "POST",
      body: JSON.stringify({ client_id: clientConfigModalId }),
    });
    if (refreshed) showClientConfigInModal(refreshed);
    if (status) status.textContent = t("common.saved") || "OK";
    if (typeof toast === "function") toast(t("proto.reality_saved") || t("common.saved"), "ok");
  } catch (err) {
    if (status) status.textContent = err.message || t("common.error");
    if (typeof toast === "function") toast(err.message || t("common.error"), "err");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

function formatBytesShort(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(v < 10 * 1024 ? 1 : 0)} KB`;
  return `${(v / 1024 ** 2).toFixed(2)} MB`;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text || ""));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function updateConfigMeta(text) {
  const codeMeta = $("#client-config-code-meta");
  if (!codeMeta) return;
  if (!text) {
    codeMeta.textContent = "";
    codeMeta.removeAttribute("title");
    return;
  }
  const size = formatBytesShort(new TextEncoder().encode(text).length);
  codeMeta.textContent = `${size} · …`;
  try {
    const hash = await sha256Hex(text);
    const short = `${hash.slice(0, 8)}…${hash.slice(-8)}`;
    codeMeta.textContent = `${size} · sha256 ${short}`;
    codeMeta.title = `SHA-256: ${hash}`;
  } catch {
    codeMeta.textContent = size;
    codeMeta.removeAttribute("title");
  }
}

function autoResizeConfigTextarea(textarea) {
  if (!textarea || textarea.classList.contains("hidden")) return;
  textarea.style.height = "auto";
  const minPx = textarea.classList.contains("is-vpn-link") ? 140 : 360;
  textarea.style.height = `${Math.max(minPx, textarea.scrollHeight + 4)}px`;
}

function applyClientConfigFormat() {
  const data = clientConfigModalData;
  const textarea = $("#client-config-text");
  if (!data || !textarea) return;
  const isWg = data.tunnel_type === "wireguard";
  let format = clientConfigFormat;
  if (isWg) format = "native";
  if (format === "vpn" && !data.vpn_link) format = data.native_config ? "native" : "vpn";
  if (format === "vpn-link" && !data.vpn_link) format = "vpn";
  clientConfigFormat = format;

  const useNative = format === "native";
  const useLink = format === "vpn-link";
  const useQr = format === "vpn";
  const text = useNative
    ? (data.native_config || data.vpn_link)
    : (data.vpn_link || data.native_config);
  textarea.value = text || "";
  requestAnimationFrame(() => autoResizeConfigTextarea(textarea));

  $("#client-config-format-vpn")?.classList.toggle("active", useQr);
  $("#client-config-format-vpn-link")?.classList.toggle("active", useLink);
  $("#client-config-format-native")?.classList.toggle("active", useNative);
  $("#client-config-format-vpn")?.setAttribute("aria-selected", String(useQr));
  $("#client-config-format-vpn-link")?.setAttribute("aria-selected", String(useLink));
  $("#client-config-format-native")?.setAttribute("aria-selected", String(useNative));
  $("#client-config-format-vpn")?.classList.toggle("hidden", isWg || !data.vpn_link);
  $("#client-config-format-vpn-link")?.classList.toggle("hidden", isWg || !data.vpn_link);
  $("#client-config-pane-vpn")?.classList.toggle("hidden", !useQr);
  $("#client-config-pane-native")?.classList.toggle("hidden", !useNative);
  const codePanel = $("#client-config-code-panel");
  const codeLabel = $("#client-config-code-label");
  if (codeLabel) {
    codeLabel.textContent = useNative
      ? (isWg ? t("config.wg_conf") : t("config.conf_file"))
      : t("config.vpn_link");
  }
  updateConfigMeta(useQr ? "" : (text || ""));
  codePanel?.classList.toggle("hidden", useQr);
  codePanel?.classList.toggle("is-vpn-link", useLink);
  codePanel?.classList.toggle("is-native-conf", useNative);
  textarea.classList.toggle("hidden", useQr);
  textarea.classList.toggle("is-vpn-link", useLink);
  textarea.classList.toggle("is-native-conf", useNative);
  if (useQr) {
    renderClientConfigQr(data);
  } else {
    $("#client-config-qr-wrap")?.classList.add("hidden");
  }
  const copyBtn = $("#client-config-copy");
  if (copyBtn) {
    copyBtn.textContent = useLink ? t("config.copy_vpn") : useNative ? t("config.copy_conf") : t("common.copy");
    copyBtn.classList.toggle("hidden", useQr);
  }
}

function setClientConfigFormat(format) {
  if (format === "native") clientConfigFormat = "native";
  else if (format === "vpn-link") clientConfigFormat = "vpn-link";
  else clientConfigFormat = "vpn";
  applyClientConfigFormat();
}

function showClientConfigInModal(data) {
  const unavailable = $("#client-config-unavailable");
  const available = $("#client-config-available");
  const textarea = $("#client-config-text");
  const copyBtn = $("#client-config-copy");
  if (!data) {
    clientConfigModalData = null;
    renderClientConfigQr(null);
    available?.classList.add("hidden");
    unavailable?.classList.remove("hidden");
    textarea?.classList.add("hidden");
    if (textarea) textarea.value = "";
    if (copyBtn) copyBtn.disabled = true;
    return;
  }
  const configText = data.vpn_link || data.native_config;
  clientConfigModalData = data;
  if (configText) {
    unavailable?.classList.add("hidden");
    available?.classList.remove("hidden");
    textarea?.classList.remove("hidden");
    if (copyBtn) copyBtn.disabled = false;
    clientConfigQrChunkIndex = 0;
    clientConfigFormat = data.vpn_link ? "vpn" : "native";
    updateClientConfigMeta(data);
    applyClientConfigFormat();
    return;
  }
  renderClientConfigQr(null);
  available?.classList.add("hidden");
  textarea?.classList.add("hidden");
  if (textarea) textarea.value = "";
  if (copyBtn) copyBtn.disabled = true;
  unavailable?.classList.remove("hidden");
}

function closeClientConfigModal() {
  $("#client-config-modal")?.classList.add("hidden");
  clientConfigModalId = null;
  clientConfigModalName = "";
  clientConfigModalData = null;
  $("#client-config-reality-wrap")?.classList.add("hidden");
  renderClientConfigQr(null);
}

async function copyClientConfig() {
  const text = $("#client-config-text")?.value?.trim();
  if (!text) return;
  const copyBtn = $("#client-config-copy");
  const prevLabel = copyBtn?.textContent || t("common.copy");
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    $("#client-config-text")?.select();
    document.execCommand("copy");
  }
  if (copyBtn) {
    copyBtn.textContent = t("common.copied");
    copyBtn.classList.add("client-config-copy-done");
    setTimeout(() => {
      copyBtn.textContent = prevLabel;
      copyBtn.classList.remove("client-config-copy-done");
    }, 1800);
  }
}
