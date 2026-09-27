import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { changeLanguage, isLanguage } from "@/i18n";
import { api, onUnauthenticated, refreshSession, setAccessToken } from "@/services/api";

/** Un compte TECHNOTCHAD tel que `/platform/auth/me` le décrit. */
export interface PlatformUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  language: "fr" | "ar";
  permissions: string[];
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

interface SessionPayload {
  accessToken: string;
  expiresIn: number;
  user: PlatformUser;
}

export type LoginResult = { status: "ok" } | { status: "mfa"; challengeToken: string };

interface AuthState {
  user: PlatformUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyMfa: (challengeToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * La session TECHNOTCHAD : jeton d'accès en mémoire, rafraîchi par le cookie
 * httpOnly propre à l'administration. Rien n'est partagé avec les pharmacies.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [loading, setLoading] = useState(true);

  const open = useCallback(async (session: SessionPayload) => {
    setAccessToken(session.accessToken);
    setUser(session.user);
    if (isLanguage(session.user.language)) await changeLanguage(session.user.language);
  }, []);

  useEffect(() => {
    onUnauthenticated(() => setUser(null));
    void (async () => {
      const refreshed = await refreshSession();
      if (refreshed.ok) await open(refreshed.data as SessionPayload);
      setLoading(false);
    })();
  }, [open]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      const result = await api<SessionPayload | { mfaRequired: true; challengeToken: string }>("/platform/auth/login", { method: "POST", body: { email, password }, skipRefresh: true });
      if ("mfaRequired" in result) return { status: "mfa", challengeToken: result.challengeToken };
      await open(result);
      return { status: "ok" };
    },
    [open],
  );

  const verifyMfa = useCallback(
    async (challengeToken: string, code: string) => {
      await open(await api<SessionPayload>("/platform/auth/mfa/verify", { method: "POST", body: { challengeToken, code }, skipRefresh: true }));
    },
    [open],
  );

  const logout = useCallback(async () => {
    try {
      await api("/platform/auth/logout", { method: "POST", skipRefresh: true });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const reload = useCallback(async () => {
    setUser(await api<PlatformUser>("/platform/auth/me"));
  }, []);

  const can = useCallback((permission: string) => Boolean(user?.permissions.includes(permission)), [user]);

  const value = useMemo(() => ({ user, loading, login, verifyMfa, logout, reload, can }), [user, loading, login, verifyMfa, logout, reload, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth hors de AuthProvider");
  return context;
}
