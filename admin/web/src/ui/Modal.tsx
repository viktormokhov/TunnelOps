/** Каркас модалки: портал в body, подложка, закрытие по × и Esc. */

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { t } from "../i18n";

type Props = {
  id: string;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  subtitle?: string;
  meta?: ReactNode;
  cardClass?: string;
};

export function Modal({
  id,
  title,
  onClose,
  children,
  footer,
  subtitle,
  meta,
  cardClass = "",
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const all = document.querySelectorAll(".modal");
      if (all[all.length - 1] === rootRef.current) closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const heading = <h3 id={`${id}-title`}>{title}</h3>;

  return createPortal(
    <div
      ref={rootRef}
      id={id}
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
    >
      <div className="modal-backdrop" onClick={onClose} />
      <div className={`modal-card ${cardClass}`.trim()}>
        <header className="modal-header">
          {meta ? (
            <div className="modal-header-stack">
              {heading}
              <div className="modal-header-meta">{meta}</div>
            </div>
          ) : (
            heading
          )}
          <button
            type="button"
            className="modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {subtitle ? <p className="hint">{subtitle}</p> : null}
        {children}
        {footer ? <footer className="modal-footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
