/** Выбор merge/replace при импорте гео-списка. */

import { t } from "../i18n";

type Props = {
  open: boolean;
  summary: string;
  onClose: () => void;
  onMerge: () => void;
  onReplace: () => void;
};

export function GeoImportModal({
  open,
  summary,
  onClose,
  onMerge,
  onReplace,
}: Props) {
  if (!open) return null;
  return (
    <div
      id="geo-import-modal"
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="geo-import-title"
    >
      <div className="modal-backdrop" onClick={onClose} />
      <div className="modal-card">
        <header className="modal-header">
          <h3 id="geo-import-title">{t("geo.import_title")}</h3>
          <button
            type="button"
            className="modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <p className="hint" id="geo-import-summary" style={{ padding: "0 1.15rem" }}>
          {summary}
        </p>
        <footer className="modal-footer geo-import-footer">
          <button type="button" className="secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="secondary" id="geo-import-replace" onClick={onReplace}>
            {t("geo.replace")}
          </button>
          <button type="button" className="primary" id="geo-import-merge" onClick={onMerge}>
            {t("geo.merge")}
          </button>
        </footer>
      </div>
    </div>
  );
}
