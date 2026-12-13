/** SVG-фрагменты схемы потока трафика. */

import type { ReactNode } from "react";

export const TF_ICONS = {
  clients: (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5C15 14.17 10.33 13 8 13zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"
      />
    </svg>
  ),
  internet: (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"
      />
    </svg>
  ),
};

export function TfLinkSvg({
  kind,
  dim = false,
}: {
  kind: "in" | "merge";
  dim?: boolean;
}) {
  const dimCls = dim ? " is-dim" : "";
  const flowClass =
    kind === "merge" ? "tf-path-flow--out-merge" : "tf-path-flow--in";
  const d = "M4,20 L116,20";
  return (
    <svg viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden>
      <path className="tf-path-base" d={d} />
      <path className={`tf-path-flow ${flowClass}${dimCls}`} d={d} />
    </svg>
  );
}

export function TfForkSvg({ activeFlags }: { activeFlags: boolean[] }) {
  const flags = activeFlags.length ? activeFlags : [true];
  const n = flags.length;
  const paths: ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? 20 : 6 + (28 * i) / Math.max(n - 1, 1);
    const d = `M4,20 C42,20 52,${y.toFixed(1)} 116,${y.toFixed(1)}`;
    const dim = flags[i] ? "" : " is-dim";
    paths.push(<path key={`b${i}`} className="tf-path-base" d={d} />);
    paths.push(
      <path
        key={`f${i}`}
        className={`tf-path-flow tf-path-flow--out-exit${dim}`}
        d={d}
      />,
    );
  }
  return (
    <svg viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden>
      {paths}
    </svg>
  );
}

export function TfDirectBypassPaths({ dim }: { dim: boolean }) {
  const dimCls = dim ? " is-dim" : "";
  return (
    <>
      <path className="tf-path-base tf-direct-path-base" d="" />
      <path
        className={`tf-path-flow tf-path-flow--direct tf-direct-path-flow${dimCls}`}
        d=""
      />
    </>
  );
}