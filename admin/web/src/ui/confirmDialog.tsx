/** In-app confirm вместо window.confirm. */

import { useEffect, useState } from "react";

import { t } from "../i18n";
import { Modal } from "./Modal";

export type ConfirmOptions = {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** Если задан — OK крутит спиннер, диалог ждёт завершения, потом закрывается. */
  run?: () => Promise<void>;
};

type Pending = {
  message: string;
  opts: ConfirmOptions;
  resolve: (ok: boolean) => void;
};

let pending: Pending | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

/** Показать диалог подтверждения; true — OK, false — отмена. */
export function confirmDialog(
  message: string,
  opts: ConfirmOptions = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    if (pending) pending.resolve(false);
    pending = { message, opts, resolve };
    notify();
  });
}

function settle(ok: boolean) {
  const cur = pending;
  pending = null;
  notify();
  cur?.resolve(ok);
}

/** Хост модалки — один раз в Shell. */
export function ConfirmDialogHost() {
  const [, bump] = useState(0);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const onChange = () => {
      setWorking(false);
      bump((n) => n + 1);
    };
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  if (!pending) return null;

  const { message, opts } = pending;
  const title = opts.title || t("common.confirm_title");
  const confirmLabel = opts.confirmLabel || t("common.ok");
  const cancelLabel = opts.cancelLabel || t("common.cancel");

  const onConfirm = async () => {
    if (working) return;
    const cur = pending;
    if (!cur) return;
    const run = cur.opts.run;
    if (!run) {
      settle(true);
      return;
    }
    setWorking(true);
    try {
      await run();
      settle(true);
    } catch {
      setWorking(false);
    }
  };

  return (
    <Modal
      id="confirm-dialog"
      title={title}
      cardClass="confirm-dialog-card"
      onClose={() => {
        if (working) return;
        settle(false);
      }}
      footer={
        <div className="confirm-dialog-actions">
          <button type="button" disabled={working} onClick={() => settle(false)}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`${opts.danger ? "cd-danger-btn" : "primary"}${working ? " is-saving" : ""}`}
            disabled={working}
            onClick={() => void onConfirm()}
            autoFocus
            aria-busy={working}
          >
            {working ? <span className="btn-spinner" aria-hidden="true" /> : confirmLabel}
          </button>
        </div>
      }
    >
      <div className="modal-body confirm-dialog-body">
        <p className="confirm-dialog-message">{message}</p>
      </div>
    </Modal>
  );
}
