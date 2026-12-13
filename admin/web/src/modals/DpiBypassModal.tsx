/** Модалка обхода DPI: режим + список доменов. */

import { useEffect, useState } from "react";

import { t } from "../i18n";
import type { DpiBypassMode } from "../routing/types";
import { Modal } from "../ui/Modal";

const DPI_MODES: DpiBypassMode[] = ["off", "record"];

type Props = {
  open: boolean;
  mode: DpiBypassMode;
  domainsText: string;
  onClose: () => void;
  onSave: (mode: DpiBypassMode, domainsText: string) => void;
};

export function DpiBypassModal({
  open,
  mode,
  domainsText,
  onClose,
  onSave,
}: Props) {
  const [draftMode, setDraftMode] = useState<DpiBypassMode>(mode);
  const [draftText, setDraftText] = useState(domainsText);

  useEffect(() => {
    if (!open) return;
    setDraftMode(mode);
    setDraftText(domainsText);
  }, [open, mode, domainsText]);

  if (!open) return null;

  return (
    <Modal
      id="dpi-bypass-modal"
      title={t("domains.dpi_title")}
      onClose={onClose}
      cardClass="dpi-bypass-modal"
      footer={
        <>
          <button type="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onSave(draftMode, draftText)}
          >
            {t("common.save")}
          </button>
        </>
      }
    >
      <div className="modal-body dpi-bypass-modal-body">
        <p className="hint dpi-bypass-lead">{t("domains.dpi_hint")}</p>
        <div className="dpi-bypass-fields">
          <label className="ui-field">
            <span className="ui-field-label">{t("domains.dpi_mode")}</span>
            <select
              className="ui-select"
              value={draftMode}
              onChange={(e) => setDraftMode(e.target.value as DpiBypassMode)}
              aria-label={t("domains.dpi_mode")}
            >
              {DPI_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`domains.dpi_${m}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="ui-field">
            <span className="ui-field-label">{t("domains.dpi_list")}</span>
            <textarea
              rows={8}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder={"example.com\n.cdn.example\nwww.example.com"}
              spellCheck={false}
              autoComplete="off"
              aria-label={t("domains.dpi_list")}
            />
            <span className="hint dpi-bypass-how">{t("domains.dpi_how")}</span>
          </label>
        </div>
      </div>
    </Modal>
  );
}
