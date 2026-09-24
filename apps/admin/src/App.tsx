import type { ReactElement } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { PageLoader } from "./components/ui/Spinner";
import { useAuth } from "./contexts/AuthContext";
import { AnnouncementsPage } from "./pages/AnnouncementsPage";
import { AuditPage } from "./pages/AuditPage";
import { BackupsPage } from "./pages/BackupsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { PlansPage } from "./pages/PlansPage";
import { SecurityPage } from "./pages/SecurityPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SubscriptionsPage } from "./pages/SubscriptionsPage";
import { SupportPage, TicketPage } from "./pages/SupportPage";
import { TenantDetailPage } from "./pages/TenantDetailPage";
import { TenantsPage } from "./pages/TenantsPage";
import { UsersPage } from "./pages/UsersPage";

function RequireSession({ children }: { children: ReactElement }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/connexion" replace state={{ from: location.pathname }} />;
  // Mot de passe temporaire : rien d'autre avant de l'avoir changé.
  if (user.mustChangePassword && location.pathname !== "/securite") return <Navigate to="/securite" replace />;
  return children;
}

function Guard({ permission, children }: { permission: string; children: ReactElement }) {
  const { can } = useAuth();
  return can(permission) ? children : <Navigate to="/securite" replace />;
}

/** Le point d'entrée : une page d'accueil qui dépend des droits (le support n'a pas la surveillance). */
function Home() {
  const { can } = useAuth();
  if (can("monitoring.view")) return <DashboardPage />;
  if (can("tenants.view")) return <Navigate to="/pharmacies" replace />;
  if (can("support.view")) return <Navigate to="/support" replace />;
  return <Navigate to="/securite" replace />;
}

export default function App() {
  const { user, loading } = useAuth();
  return (
    <Routes>
      <Route path="/connexion" element={loading ? <PageLoader /> : user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route element={<RequireSession><Layout /></RequireSession>}>
        <Route index element={<Home />} />
        <Route path="pharmacies" element={<Guard permission="tenants.view"><TenantsPage /></Guard>} />
        <Route path="pharmacies/:id" element={<Guard permission="tenants.view"><TenantDetailPage /></Guard>} />
        <Route path="abonnements" element={<Guard permission="subscriptions.view"><SubscriptionsPage /></Guard>} />
        <Route path="plans" element={<Guard permission="tenants.view"><PlansPage /></Guard>} />
        <Route path="support" element={<Guard permission="support.view"><SupportPage /></Guard>} />
        <Route path="support/:id" element={<Guard permission="support.view"><TicketPage /></Guard>} />
        <Route path="annonces" element={<Guard permission="announcements.manage"><AnnouncementsPage /></Guard>} />
        <Route path="comptes" element={<Guard permission="platform_users.manage"><UsersPage /></Guard>} />
        <Route path="parametres" element={<Guard permission="tenants.view"><SettingsPage /></Guard>} />
        <Route path="sauvegardes" element={<Guard permission="backups.view"><BackupsPage /></Guard>} />
        <Route path="journal" element={<Guard permission="audit.view"><AuditPage /></Guard>} />
        <Route path="securite" element={<SecurityPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
