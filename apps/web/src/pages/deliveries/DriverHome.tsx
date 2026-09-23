import { Navigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { DashboardPage } from "@/pages/DashboardPage";

/**
 * L'accueil : le portail pour un compte client (§10), la tournée pour un
 * chauffeur sans tableau de bord (§42), le tableau de bord pour tous les autres.
 */
export function DriverHome() {
  const { user, can } = useAuth();
  if (user?.customerId) return <Navigate to="/portail" replace />;
  const driver = user?.roles.some((r) => r.code === "DRIVER") && !can("dashboard.view");
  return driver ? <Navigate to="/livraisons/tournee" replace /> : <DashboardPage />;
}
