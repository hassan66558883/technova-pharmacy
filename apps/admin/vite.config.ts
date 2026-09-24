import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * L'administration TECHNOVA : une application à part, sur son propre port,
 * pour que les comptes TECHNOTCHAD ne partagent ni session ni cookies avec les
 * pharmacies. L'API est la même, derrière le même proxy /api.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: path.resolve(import.meta.dirname, "..", ".."),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: 5191,
    host: true,
    proxy: { "/api": { target: "http://localhost:4300", changeOrigin: true } },
  },
  build: { outDir: "dist", sourcemap: true },
});
