import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "/static/ui/",
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8088", changeOrigin: true },
      "/login": { target: "http://127.0.0.1:8088", changeOrigin: true },
      "/logout": { target: "http://127.0.0.1:8088", changeOrigin: true },
      // Не трогать /static/ui — это base Vite (HMR и бандл).
      "/static/css": { target: "http://127.0.0.1:8088", changeOrigin: true },
      "/static/i18n": { target: "http://127.0.0.1:8088", changeOrigin: true },
      "/static/favicon.svg": { target: "http://127.0.0.1:8088", changeOrigin: true },
    },
  },
  build: {
    outDir: "../app/static/ui",
    emptyOutDir: true,
  },
});
