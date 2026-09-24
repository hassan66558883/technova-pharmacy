import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { PageLoader } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { FeatureLockedPage } from "@/pages/FeatureLockedPage";

/**
 * Gardes de routes. Elles décident ce que l'interface *propose* ; l'API refuse
 * indépendamment tout ce que l'acteur, son plan ou sa licence n'autorisent pas.
 */

export function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user } = useAuth();
  const location = useLocation();
  if (isLoading) return <PageLoader />;
  if (!isAuthenticated) return <Navigate to="/connexion" state={{ from: location }} replace />;
  if (user?.mustChangePassword && location.pathname !== "/changer-mot-de-passe") return <Navigate to="/changer-mot-de-passe" replace />;
  // La pharmacie exige la 2FA de ses administrateurs : le profil, où on l'active, d'abord.
  if (user?.mfaSetupRequired && location.pathname !== "/profil") return <Navigate to="/profil" replace />;
  return <>{children}</>;
}

/**
 * Tant que l'assistant d'ouverture n'est pas terminé, l'utilisateur y est
 * ramené : l'administrateur pour le remplir, les autres pour attendre.
 */
export function RequireOnboarded({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (user?.tenantStatus === "ONBOARDING" && location.pathname !== "/bienvenue") return <Navigate to="/bienvenue" replace />;
  return <>{children}</>;
}

export function RequirePermission({ permissions, children, anyOf = false }: { permissions: string[]; children: ReactNode; anyOf?: boolean }) {
  const { can, canAny } = useAuth();
  const allowed = anyOf ? canAny(...permissions) : can(...permissions);
  if (!allowed) return <Navigate to="/interdit" replace />;
  return <>{children}</>;
}

/** Une page d'un module que le plan n'inclut pas : on explique, on ne cache pas. */
export function RequireFeature({ feature, children }: { feature: string; children: ReactNode }) {
  const { hasFeature } = useAuth();
  if (!hasFeature(feature)) return <FeatureLockedPage feature={feature} />;
  return <>{children}</>;
}

export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, user } = useAuth();
  if (isLoading) return <PageLoader />;
  if (isAuthenticated) return <Navigate to={user?.mustChangePassword ? "/changer-mot-de-passe" : "/"} replace />;
  return <>{children}</>;
}
