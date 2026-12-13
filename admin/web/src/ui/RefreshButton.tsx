/** Иконка «Обновить» с вращением на время busy. */

import { t } from "../i18n";

type Props = {
  busy?: boolean;
  onClick: () => void;
  title?: string;
  id?: string;
};

export function RefreshButton({ busy = false, onClick, title, id }: Props) {
  const label = title || t("common.refresh");
  return (
    <button
      type="button"
      id={id}
      className={`icon-btn${busy ? " is-busy" : ""}`}
      title={label}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={onClick}
    >
      <svg className="icon-btn-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M20 12a8 8 0 1 1-2.2-5.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M20 4v5h-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
