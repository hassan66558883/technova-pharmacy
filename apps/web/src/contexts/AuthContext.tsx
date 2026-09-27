import type { AuthenticatedUser } from "@technova/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { changeLanguage, currentLanguage, isLanguage } from "@/i18n";
import { api, onUnauthenticated, refreshSession, setAccessToken } from "@/services/api";

/**
 * État de session du client.
 *
 * `can()` cache les contrôles que l'utilisateur ne peut pas utiliser ;
 * `hasFeature()` ceux que le plan de la pharmacie n'inclut pas ; `canWrite`
 * est faux quand la licence est en lecture seule. Ce n'est jamais la frontière
 * de sécurité : l'API refuse la même action de son côté. La langue du profil
 * est appliquée dès que la session est connue.
 */

interface SessionPayload {
  accessToken: string;
  expiresIn: number;
  user: AuthenticatedUser;
}

type LoginOutcome = { kind: "session"; user: AuthenticatedUser } | { kind: "mfa"; challengeToken: string };

interface AuthContextValue {
  user: AuthenticatedUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  can: (...permissions: string[]) => boolean;
  canAny: (...permissions: string[]) => boolean;
  hasFeature: (...features: string[]) => boolean;
  /** Faux quand la licence est en lecture seule (délai de grâce) ou bloquée. */
  canWrite: boolean;
  /** Change l'agence de travail ; le jeton est réémis pour elle. */
  switchBranch: (branchId: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<LoginOutcome>;
  verifyMfa: (challengeToken: string, code: string) => Promise<AuthenticatedUser>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setLanguage: (language: "fr" | "ar") => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function applyProfileLanguage(user: AuthenticatedUser | null): Promise<void> {
  if (user && isLanguage(user.language) && user.language !== currentLanguage()) await changeLanguage(user.language);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await refreshSession();
      if (cancelled) return;
      const restored = result.ok ? (result.data.user as AuthenticatedUser) : null;
      await applyProfileLanguage(restored);
      setUser(restored);
      setIsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    onUnauthenticated(() => {
      setAccessToken(null);
      setUser(null);
    });
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<LoginOutcome> => {
    const result = await api<SessionPayload | { mfaRequired: true; challengeToken: string }>("/auth/login", {
      method: "POST",
      body: { email, password },
      skipRefresh: true,
    });
    if ("mfaRequired" in result) return { kind: "mfa", challengeToken: result.challengeToken };
    setAccessToken(result.accessToken);
    await applyProfileLanguage(result.user);
    setUser(result.user);
    return { kind: "session", user: result.user };
  }, []);

  const verifyMfa = useCallback(async (challengeToken: string, code: string) => {
    const result = await api<SessionPayload>("/auth/mfa/verify", { method: "POST", body: { challengeToken, code }, skipRefresh: true });
    setAccessToken(result.accessToken);
    await applyProfileLanguage(result.user);
    setUser(result.user);
    return result.user;
  }, []);

  // Poste inactif : la session se ferme au bout du délai fixé par la pharmacie.
  useEffect(() => {
    if (!user) return;
    const limit = Math.max(5, user.idleTimeoutMinutes || 30) * 60_000;
    let timer = setTimeout(expire, limit);
    function expire() {
      void api("/auth/logout", { method: "POST", skipRefresh: true }).catch(() => undefined);
      setAccessToken(null);
      setUser(null);
      try {
        sessionStorage.setItem("technova.idleLogout", "1");
      } catch {
        /* l'écran de connexion n'affichera simplement pas le motif */
      }
    }
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(expire, limit);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) window.addEventListener(name, reset, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const name of events) window.removeEventListener(name, reset);
    };
  }, [user]);

  const signOut = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", skipRefresh: true });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await api<AuthenticatedUser>("/auth/me");
    setUser(me);
  }, []);

  const setLanguage = useCallback(
    async (language: "fr" | "ar") => {
      await changeLanguage(language);
      if (user) {
        await api("/auth/preferences", { method: "POST", body: { language } });
        setUser({ ...user, language });
      }
    },
    [user],
  );

  const switchBranch = useCallback(async (branchId: string) => {
    const result = await api<SessionPayload>("/auth/branch", { method: "POST", body: { branchId } });
    setAccessToken(result.accessToken);
    setUser(result.user);
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const permissions = new Set(user?.permissions ?? []);
    const features = new Set(user?.features ?? []);
    const isTenantAdmin = user?.isTenantAdmin ?? false;
    return {
      user,
      isLoading,
      isAuthenticated: user !== null,
      can: (...required: string[]) => isTenantAdmin || required.every((key) => permissions.has(key)),
      canAny: (...required: string[]) => isTenantAdmin || required.some((key) => permissions.has(key)),
      hasFeature: (...required: string[]) => required.every((code) => features.has(code)),
      canWrite: (user?.license?.access ?? "FULL") === "FULL",
      switchBranch,
      signIn,
      verifyMfa,
      signOut,
      refreshUser,
      setLanguage,
    };
  }, [user, isLoading, signIn, verifyMfa, signOut, refreshUser, setLanguage, switchBranch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return context;
}
