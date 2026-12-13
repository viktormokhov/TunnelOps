import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webAssets = path.join(rootDir, "assets");

/** Раздаёт admin/web/assets под /static/* в dev (кроме /static/ui). */
function serveWebAssets(): Plugin {
  return {
    name: "serve-web-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const raw = req.url || "";
        if (!raw.startsWith("/static/") || raw.startsWith("/static/ui")) {
          next();
          return;
        }
        const rel = decodeURIComponent(raw.slice("/static/".length).split("?")[0] || "");
        const file = path.normalize(path.join(webAssets, rel));
        if (!file.startsWith(webAssets) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
          next();
          return;
        }
        const ext = path.extname(file).toLowerCase();
        const types: Record<string, string> = {
          ".css": "text/css; charset=utf-8",
          ".json": "application/json; charset=utf-8",
          ".svg": "image/svg+xml",
        };
        res.statusCode = 200;
        res.setHeader("Content-Type", types[ext] || "application/octet-stream");
        res.setHeader("Cache-Control", "no-cache");
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), serveWebAssets()],
  base: "/static/ui/",
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8088", changeOrigin: true },
      // GET /login — Vite SPA; POST — FastAPI сессия
      "/login": {
        target: "http://127.0.0.1:8088",
        changeOrigin: true,
        bypass(req) {
          if (req.method === "GET" || req.method === "HEAD") {
            return "/index.html";
          }
        },
      },
      "/logout": { target: "http://127.0.0.1:8088", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
