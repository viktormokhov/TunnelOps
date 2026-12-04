/// <reference types="vite/client" />

interface Window {
  __tunnelMotion?: {
    animate: (
      el: Element,
      keyframes: Record<string, unknown>,
      options?: Record<string, unknown>,
    ) => unknown;
  };
}
