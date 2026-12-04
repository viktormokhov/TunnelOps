// LLM settings form. Classic globals.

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
  $("#llm-settings-form")?.addEventListener("submit", saveLlmSettings);
  $("#llm-settings-test")?.addEventListener("click", testLlmSettings);
  if ($("#llm-settings-form")) loadLlmSettings();
});
