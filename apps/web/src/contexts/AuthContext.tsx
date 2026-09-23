import type { AuthenticatedUser } from "@medpharma/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { changeLanguage, currentLanguage, isLanguage } from "@/i18n";
import { api, onUnauthenticated, refreshSession, setAccessToken } from "@/services/api";

/**
 * État de session du client.
 *
 * `can()` cache les contrôles que l'utilisateur ne peut pas utiliser — ce
 * n'est jamais la frontière de sécurité : l'API refuse la même action de son
 * côté. La langue du profil est appliquée dès que la session est connue (§4).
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

  const value = useMemo<AuthContextValue>(() => {
    const permissions = new Set(user?.permissions ?? []);
    const isSuperAdmin = user?.isSuperAdmin ?? false;
    return {
      user,
      isLoading,
      isAuthenticated: user !== null,
      can: (...required: string[]) => isSuperAdmin || required.every((key) => permissions.has(key)),
      canAny: (...required: string[]) => isSuperAdmin || required.some((key) => permissions.has(key)),
      signIn,
      verifyMfa,
      signOut,
      refreshUser,
      setLanguage,
    };
  }, [user, isLoading, signIn, verifyMfa, signOut, refreshUser, setLanguage]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return context;
}
