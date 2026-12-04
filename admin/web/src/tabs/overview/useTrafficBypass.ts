/** Позиционирование direct-bypass на схеме потока. */

import { useEffect, useRef } from "react";

export function useTrafficBypass(active: boolean): void {
  const lastPath = useRef("");

  useEffect(() => {
    if (!active) return;

    const position = () => {
      const wrap = document.querySelector(
        "#traffic-flow-diagram .tf-flow-wrap",
      );
      if (!wrap) return;
      const gw = wrap.querySelector(".tf-node-gateway");
      const net = wrap.querySelector(".tf-node-internet");
      const svg = wrap.querySelector(".tf-direct-bypass-svg");
      const pathBase = wrap.querySelector(
        ".tf-direct-path-base",
      ) as SVGPathElement | null;
      const pathFlow = wrap.querySelector(
        ".tf-direct-path-flow",
      ) as SVGPathElement | null;
      if (!gw || !net || !svg || !pathBase || !pathFlow) return;

      const wrapRect = wrap.getBoundingClientRect();
      if (wrapRect.width < 1 || wrapRect.height < 1) return;

      const gwRect = gw.getBoundingClientRect();
      const netRect = net.getBoundingClientRect();
      const directRow = gw.querySelector(".tf-gw-policy-direct");
      const startRect = directRow
        ? directRow.getBoundingClientRect()
        : gwRect;

      const x1 = gwRect.right - wrapRect.left - 1;
      const y1 = startRect.top + startRect.height / 2 - wrapRect.top;
      const x2 = netRect.left - wrapRect.left + 3;
      const y2 = netRect.top + netRect.height / 2 - wrapRect.top;

      const dx = Math.max(24, x2 - x1);
      const exits = wrap.querySelector(".tf-node-exits");
      let cy = Math.max(y1, y2) + Math.min(96, Math.max(44, dx * 0.22 + 32));
      if (exits) {
        const exitsBottom = exits.getBoundingClientRect().bottom - wrapRect.top;
        cy = Math.max(cy, exitsBottom + 32);
      }
      const cx1 = x1 + dx * 0.33;
      const cx2 = x1 + dx * 0.67;
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy.toFixed(1)} ${cx2.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      if (d === lastPath.current) return;
      lastPath.current = d;

      pathBase.setAttribute("d", d);
      pathFlow.setAttribute("d", d);

      svg.setAttribute(
        "viewBox",
        `0 0 ${Math.ceil(wrapRect.width)} ${Math.ceil(wrapRect.height)}`,
      );
      svg.setAttribute("preserveAspectRatio", "none");
    };

    const schedule = () => {
      requestAnimationFrame(position);
    };

    lastPath.current = "";
    schedule();

    let resizeTimer = 0;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(schedule, 150);
    };
    window.addEventListener("resize", onResize);

    let ro: ResizeObserver | undefined;
    const root = document.getElementById("traffic-flow-diagram");
    if (root && typeof ResizeObserver !== "undefined") {
      let roTimer = 0;
      ro = new ResizeObserver(() => {
        clearTimeout(roTimer);
        roTimer = window.setTimeout(schedule, 150);
      });
      ro.observe(root);
    }

    return () => {
      window.removeEventListener("resize", onResize);
      clearTimeout(resizeTimer);
      ro?.disconnect();
    };
  }, [active]);
}