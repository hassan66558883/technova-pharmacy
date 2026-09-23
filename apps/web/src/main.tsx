import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { applyTheme, readTheme } from "./components/ui/ThemeToggle";
import { AuthProvider } from "./contexts/AuthContext";
import { ToastProvider } from "./contexts/ToastContext";
import "./i18n";
import "./index.css";

// Appliqué avant le premier rendu pour éviter un flash du mauvais thème.
applyTheme(readTheme());

/**
 * Mise à jour du service worker (§42). En `registerType: "prompt"`, la nouvelle
 * version attend : on prévient, l'utilisateur décide. Recharger sous les doigts
 * de quelqu'un qui saisit une réception lui ferait perdre sa saisie.
 */
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent("medpharma:sw-update", { detail: { apply: () => void updateSW(true) } }));
  },
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (failureCount, error) => failureCount < 2 && (error as { status?: number }).status !== 403 && (error as { status?: number }).status !== 404,
      refetchOnWindowFocus: false,
    },
  },
});

const container = document.getElementById("root");
if (!container) throw new Error("Élément racine absent de index.html");

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
