/** Motion One: вход панели и подъём стеклянных карточек. */

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function animatePanelEnter(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove("panel-enter");
  void el.offsetWidth;
  el.classList.add("panel-enter");
  window.__tunnelMotion?.animate(
    el,
    { opacity: [0, 1], y: [8, 0] },
    { duration: 0.28, easing: "ease-out" },
  );
}

export function bindGlassCardMotion(root: ParentNode = document): void {
  const motion = window.__tunnelMotion;
  if (prefersReducedMotion() || !motion?.animate) return;
  root.querySelectorAll<HTMLElement>(".dashboard-card, .traffic-flow-card").forEach((card) => {
    if (card.classList.contains("health-card") || card.id === "system-health-card") return;
    if (card.dataset.glassBound === "1") return;
    card.dataset.glassBound = "1";
    card.classList.add("glass-lift");
    card.addEventListener("mouseenter", () => {
      motion.animate(card, { y: -4 }, { duration: 0.18, easing: "ease-out" });
    });
    card.addEventListener("mouseleave", () => {
      motion.animate(card, { y: 0 }, { duration: 0.2, easing: "ease-out" });
    });
  });
}
