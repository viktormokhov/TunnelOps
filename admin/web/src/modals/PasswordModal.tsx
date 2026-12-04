/** Модалка смены пароля. */

import { useState, type FormEvent } from "react";

import { api } from "../api";
import { t } from "../i18n";
import { withBusy } from "../ui/busy";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function PasswordModal({ open, onClose }: Props) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const current = (form.elements.namedItem("pwd-current") as HTMLInputElement).value;
    const newPwd = (form.elements.namedItem("pwd-new") as HTMLInputElement).value;
    const confirm = (form.elements.namedItem("pwd-confirm") as HTMLInputElement).value;
    if (newPwd !== confirm) {
      setStatus(t("account.password_mismatch"));
      return;
    }
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.saving"));
      try {
        const data = (await api("/api/settings/password", {
          method: "POST",
          body: JSON.stringify({
            current_password: current,
            new_password: newPwd,
          }),
        })) as { ok?: boolean; message?: string; error?: string } | null;
        if (!data) return;
        if (data.ok) {
          setStatus(data.message || t("account.password_changed"));
          form.reset();
          setTimeout(onClose, 700);
        } else {
          setStatus(data.error || t("common.error"));
        }
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  }

  return (
    <div id="password-modal" className="modal" role="dialog" aria-modal="true">
      <div className="modal-backdrop" onClick={onClose} />
      <div className="modal-card" style={{ width: "min(420px,96vw)" }}>
        <header className="modal-header">
          <h3 id="password-modal-title">{t("account.password")}</h3>
          <button
            type="button"
            className="modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <form className="settings-form" style={{ padding: "0 1.15rem 1.15rem" }} onSubmit={onSubmit}>
          <label className="ui-field">
            <span className="ui-field-label">{t("account.current")}</span>
            <input type="password" name="pwd-current" autoComplete="current-password" required />
          </label>
          <label className="ui-field">
            <span className="ui-field-label">{t("account.new")}</span>
            <input
              type="password"
              name="pwd-new"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          <label className="ui-field">
            <span className="ui-field-label">{t("account.repeat")}</span>
            <input
              type="password"
              name="pwd-confirm"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          <div className="settings-form-footer">
            <button type="submit" className={`primary${busy ? " is-saving" : ""}`} disabled={busy}>
              {t("account.password")}
            </button>
            <span className="hint" role="status">
              {status}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
