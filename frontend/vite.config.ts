import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig(({ mode }) => ({
  build: { outDir: mode === "cloud" ? "dist-cloud" : "dist" },
  publicDir: mode === "cloud" ? false : "public",
  define: { __DL_CLOUD__: JSON.stringify(mode === "cloud") },
  plugins: [react(), tailwind()],
  server: {
    host: "127.0.0.1",
    port: 5179,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:18079" },
  },
}));
