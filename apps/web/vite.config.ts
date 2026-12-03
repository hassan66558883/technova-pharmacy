import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["favicon.svg", "logo.svg", "brand/mark.svg", "brand/logo-full.svg", "icons/apple-touch-icon.png", "offline.html"],
      manifest: {
        name: "TECHNOVA PHARMACY",
        short_name: "TECHNOVA",
        description: "Gestion de pharmacie et point de vente — TECHNOTCHAD",
        lang: "fr",
        dir: "ltr",
        theme_color: "#0f1d4a",
        background_color: "#f4f7f5",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // L'API n'est jamais mise en cache : le stock et les prix doivent être frais.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          { urlPattern: /^\/api\//, handler: "NetworkOnly" },
        ],
        // Le repli de navigation reste la coquille de l'application : c'est elle
        // qui sait router /produits/:id hors ligne. `offline.html` ne peut PAS
        // tenir ce rôle — il répondrait à *toutes* les navigations et casserait
        // chaque lien profond. Il est précaché (globPatterns) et sert de page de
        // secours quand la coquille elle-même n'a pas pu démarrer (§42).
        navigateFallback: "index.html",
        navigateFallbackAllowlist: [/^(?!\/offline\.html).*/],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // La coquille de l'application pèse plus que les 2 Mio par défaut de
        // Workbox. Sans ce relèvement elle serait écartée du précache, et un
        // poste hors ligne n'aurait plus rien à afficher — ce qui viderait la
        // PWA de son intérêt.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
    }),
  ],
  envDir: path.resolve(import.meta.dirname, "..", ".."),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: 5190,
    host: true,
    proxy: { "/api": { target: "http://localhost:4300", changeOrigin: true } },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    // Les bibliothèques changent moins souvent que l'application : dans leurs
    // propres fichiers, elles restent en cache d'un déploiement à l'autre.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 2 },
            { name: "vendor", test: /node_modules/, priority: 1 },
          ],
        },
      },
    },
  },
});
