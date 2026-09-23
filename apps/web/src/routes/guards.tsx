import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { PageLoader } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Gardes de routes. Elles décident ce que l'interface *propose* ; l'API refuse
 * indépendamment tout ce que l'acteur n'a pas le droit de faire.
 */

export function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user } = useAuth();
  const location = useLocation();
  if (isLoading) return <PageLoader />;
  if (!isAuthenticated) return <Navigate to="/connexion" state={{ from: location }} replace />;
  if (user?.mustChangePassword && location.pathname !== "/changer-mot-de-passe") return <Navigate to="/changer-mot-de-passe" replace />;
  return <>{children}</>;
}

export function RequirePermission({ permissions, children, anyOf = false }: { permissions: string[]; children: ReactNode; anyOf?: boolean }) {
  const { can } = useAuth();
  const allowed = anyOf ? permissions.some((p) => can(p)) : can(...permissions);
  if (!allowed) return <Navigate to="/interdit" replace />;
  return <>{children}</>;
}

/**
 * Le portail et l'application ne se mélangent pas (§10, §27). Un compte
 * rattaché à un client n'ouvre que `/portail/*` ; un compte interne n'a rien à
 * y faire — l'API refuse les deux de son côté, ces gardes évitent seulement un
 * écran vide.
 */
export function RequireInternal({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.customerId) return <Navigate to="/portail" replace />;
  return <>{children}</>;
}

export function RequirePortal({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user?.customerId) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user } = useAuth();
  if (isLoading) return <PageLoader />;
  if (isAuthenticated) return <Navigate to={user?.mustChangePassword ? "/changer-mot-de-passe" : "/"} replace />;
  return <>{children}</>;
}
