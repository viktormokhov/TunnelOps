/** Справка по гео-блокировкам. */

import { t } from "../i18n";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function GeoHelpModal({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <div
      id="geo-help-modal"
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="geo-help-title"
    >
      <div className="modal-backdrop" onClick={onClose} />
      <div className="modal-card modal-card-wide">
        <header className="modal-header">
          <h3 id="geo-help-title">{t("help.geo_title")}</h3>
          <button
            type="button"
            className="modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div
          className="clients-help-body"
          dangerouslySetInnerHTML={{ __html: t("help.geo_body") }}
        />
      </div>
    </div>
  );
}
