/** Иконки типа устройства клиента (Lucide-подобные stroke SVG). */

import type { ClientIcon } from "./types";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** Глиф устройства: computer / server / router / phone. */
export function ClientIconGlyph({ icon }: { icon: ClientIcon | undefined }) {
  const kind = icon || "computer";
  if (kind === "server") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3.5" y="3.5" width="17" height="6" rx="1.5" {...stroke} />
        <rect x="3.5" y="14.5" width="17" height="6" rx="1.5" {...stroke} />
        <path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" {...stroke} />
      </svg>
    );
  }
  if (kind === "router") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3.5" y="11" width="17" height="7" rx="1.8" {...stroke} />
        <path d="M7 14.5h.01M11 14.5h.01M7 7.2c1.4-1.4 3.3-2.1 5-2.1s3.6.7 5 2.1M9.2 9c.8-.8 1.8-1.2 2.8-1.2s2 .4 2.8 1.2" {...stroke} />
      </svg>
    );
  }
  if (kind === "phone") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="7" y="2.5" width="10" height="19" rx="2.2" {...stroke} />
        <path d="M11 18.5h2" {...stroke} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="12" rx="1.8" {...stroke} />
      <path d="M8 20.5h8M12 16.5v4" {...stroke} />
    </svg>
  );
}

export const CLIENT_ICON_VALUES = ["computer", "server", "router", "phone"] as const;
