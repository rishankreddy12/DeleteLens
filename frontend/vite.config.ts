import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig(({ mode }) => ({
  build: { outDir: mode === "cloud" ? "dist-cloud" : "dist" },
  publicDir: mode === "cloud" ? false : "public",
  define: { __DL_CLOUD__: JSON.stringify(mode === "cloud") },
  plugins: [
    react(),
    tailwind(),
    {
      name: "deletelens-error-page",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: mode === "cloud" ? "404.html" : "error/404.html",
          source: readFileSync("404.html", "utf8"),
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5179,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:18079" },
  },
}));
