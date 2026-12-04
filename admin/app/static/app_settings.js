// Password, access policy, backup. Classic globals.

const passwordForm = $("#password-form");
if (passwordForm) passwordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const current = $("#pwd-current").value;
  const newPwd = $("#pwd-new").value;
  const confirm = $("#pwd-confirm").value;
  const status = $("#password-status");
  const button = passwordForm.querySelector('button[type="submit"]');
  if (newPwd !== confirm) {
    status.textContent = t("account.password_mismatch");
    return;
  }
  await withButtonSaving(button, async () => {
    status.textContent = t("common.saving");
    try {
      const data = await api("/api/settings/password", {
        method: "POST",
        body: JSON.stringify({ current_password: current, new_password: newPwd }),
      });
      if (!data) return;
      if (data.ok) {
        status.textContent = data.message || t("account.password_changed");
        e.target.reset();
        setTimeout(() => $("#password-modal")?.classList.add("hidden"), 700);
      } else {
        status.textContent = data.error || t("common.error");
      }
    } catch (err) {
      status.textContent = String(err.message || err);
    }
  });
});

async function runSettingsOp(path, statusEl, button) {
  await withButtonSaving(button, async () => {
    if (statusEl) {
      statusEl.textContent = t("common.working");
      statusEl.classList.remove("is-ok", "is-err", "is-warn");
    }
    try {
      const data = await api(path, { method: "POST" });
      if (!data) return;
      const steps = data.steps || [];
      const formatted = formatApplySteps(steps);
      if (statusEl) {
        statusEl.textContent = formatted
          || (data.ok === false ? (data.stderr || data.stdout || t("common.error")).slice(0, 120) : t("common.done"));
        statusEl.classList.toggle("is-ok", data.ok !== false);
        statusEl.classList.toggle("is-err", data.ok === false);
      }
      loadStats();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = String(err.message || err);
        statusEl.classList.add("is-err");
        statusEl.classList.remove("is-ok", "is-warn");
      }
    }
  });
}

function fillAccessPolicyForm(policy) {
  const cidr = $("#access-lan-cidr");
  const peer = $("#access-peer-isolation");
  const failClosed = $("#routing-fail-closed");
  const hint = $("#access-policy-hint");
  if (!policy) return;
  if (cidr) cidr.value = policy.lan_cidr || "";
  if (peer) peer.checked = policy.peer_isolation !== false;
  if (failClosed && typeof routingSettings !== "undefined") {
    failClosed.checked = routingSettings.fail_closed !== false;
  }
  if (hint) {
    const lanOn = !!(clientsSettings?.features?.lan_access);
    const lanN = (policy.lan_allow || []).length;
    const admN = (policy.admin_ips || []).length;
    const parts = [];
    if (lanOn) parts.push(t("settings.lan_allow", { n: lanN }));
    parts.push(
      t("settings.admins", { n: admN }) + (admN ? "" : t("settings.admins_empty")),
    );
    hint.textContent = parts.join(" · ");
  }
}

const accessPolicyForm = $("#access-policy-form");
if (accessPolicyForm) {
  accessPolicyForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const status = $("#access-policy-status");
    const body = {
      peer_isolation: !!$("#access-peer-isolation")?.checked,
    };
    const cidrEl = $("#access-lan-cidr");
    if (cidrEl) body.lan_cidr = (cidrEl.value || "").trim();
    if (status) status.textContent = t("common.saving");
    const data = await api("/api/settings/access-policy", {
      method: "PUT",
      body: JSON.stringify(body),
    });
    if (!data) {
      if (status) status.textContent = t("common.error");
      return;
    }
    const wantFailClosed = !!$("#routing-fail-closed")?.checked;
    let failClosedOk = true;
    if (typeof routingSettings !== "undefined" && routingSettings.fail_closed !== wantFailClosed) {
      const prev = { ...(routingSettings || {}) };
      const routeBody = {
        default_exit: prev.default_exit,
        exit_colors: prev.exit_colors || {},
        domain_routes: prev.domain_routes || [],
        ip_cidr_routes: prev.ip_cidr_routes || [],
        custom_exits: prev.custom_exits || [],
        fail_closed: wantFailClosed,
      };
      const routed = await api("/api/routing/settings", {
        method: "PUT",
        body: JSON.stringify(routeBody),
      });
      failClosedOk = !!routed;
      if (routed && typeof loadRoutingSettings === "function") {
        await loadRoutingSettings({ light: true });
      }
    }
    if (data.policy) {
      if (typeof clientsSettings !== "undefined") {
        clientsSettings.access_policy = data.policy;
        clientsSettings.lan_access = { cidr: data.policy.lan_cidr, allow: data.policy.lan_allow };
      }
      fillAccessPolicyForm(data.policy);
    }
    if (status) {
      const ok = !!data.ok && failClosedOk;
      status.textContent = ok ? t("common.saved") : ((data.steps || []).join(" · ") || t("common.error"));
      status.classList.toggle("is-ok", ok);
      status.classList.toggle("is-err", !ok);
    }
    if (typeof renderClientsTable === "function") renderClientsTable();
  });
}

const settingsBackup = $("#settings-backup");
const settingsRestore = $("#settings-restore");
const settingsRestoreFile = $("#settings-restore-file");
const settingsBackupStatus = $("#settings-backup-status");

if (settingsRestoreFile) {
  const label = $("#settings-restore-file-label");
  const syncRestoreFile = () => {
    const file = settingsRestoreFile.files && settingsRestoreFile.files[0];
    if (label) label.textContent = file ? file.name : t("backup.choose");
    if (label) label.classList.toggle("has-file", !!file);
    if (settingsRestore) settingsRestore.disabled = !file;
  };
  settingsRestoreFile.addEventListener("change", syncRestoreFile);
  syncRestoreFile();
}

if (settingsBackup) {
  settingsBackup.addEventListener("click", () =>
    withButtonSaving(settingsBackup, async () => {
      if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.preparing");
      try {
        const r = await fetch("/api/settings/backup");
        if (r.status === 401) {
          location.href = "/login";
          return;
        }
        if (!r.ok) throw new Error(await r.text());
        const blob = await r.blob();
        const dispo = r.headers.get("Content-Disposition") || "";
        const match = dispo.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : "tunnelops-backup.json";
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.downloaded");
      } catch (err) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = String(err.message || err);
      }
    }),
  );
}

if (settingsRestore && settingsRestoreFile) {
  settingsRestore.addEventListener("click", () =>
    withButtonSaving(settingsRestore, async () => {
      const file = settingsRestoreFile.files && settingsRestoreFile.files[0];
      if (!file) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.choose_file");
        return;
      }
      if (
        !window.confirm(
          t("backup.confirm"),
        )
      ) {
        return;
      }
      if (settingsBackupStatus) settingsBackupStatus.textContent = t("backup.restoring");
      try {
        const text = await file.text();
        const payload = JSON.parse(text);
        const data = await api("/api/settings/restore", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!data) return;
        const steps = data.steps || [];
        if (settingsBackupStatus) {
          settingsBackupStatus.textContent = steps.length
            ? t("backup.restored", { steps: steps.slice(0, 4).join("; ") + (steps.length > 4 ? "…" : "") })
            : t("common.done");
        }
        settingsRestoreFile.value = "";
        loadStats();
        if ($("#panel-clients")?.classList.contains("active")) loadClientsSettings();
        if ($("#panel-exits")?.classList.contains("active") || $("#panel-ip-cidr")?.classList.contains("active") || $("#panel-domains")?.classList.contains("active")) {
          loadRoutingSettings();
        }
      } catch (err) {
        if (settingsBackupStatus) settingsBackupStatus.textContent = String(err.message || err);
      }
    }),
  );
}
