import { lazy, Suspense, type ReactNode } from "react";
import { Route, Routes } from "react-router-dom";
import { PageLoader } from "@/components/ui/Spinner";
import { AppLayout } from "@/layouts/AppLayout";
import { AuthLayout } from "@/layouts/AuthLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { ForbiddenPage } from "@/pages/ForbiddenPage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { UpdateToast } from "@/components/pwa/UpdateToast";
import { RedirectIfAuthenticated, RequireAuth, RequireFeature, RequireOnboarded, RequirePermission } from "@/routes/guards";

/**
 * Chaque page est un morceau de bundle chargé à la première visite : le premier
 * écran ne paie que la coquille, la connexion et le tableau de bord.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- chaque page a ses propres props
type AnyPage = React.ComponentType<any>;
const page = <K extends string>(loader: () => Promise<{ [P in K]: AnyPage }>, name: K) => lazy(() => loader().then((m) => ({ default: m[name] })));

const AuditPage = page(() => import("@/pages/AuditPage"), "AuditPage");
const ChangePasswordPage = page(() => import("@/pages/ChangePasswordPage"), "ChangePasswordPage");
const CompanyPage = page(() => import("@/pages/CompanyPage"), "CompanyPage");
const ForgotPasswordPage = page(() => import("@/pages/ForgotPasswordPage"), "ForgotPasswordPage");
const NotificationsPage = page(() => import("@/pages/NotificationsPage"), "NotificationsPage");
const ProfilePage = page(() => import("@/pages/ProfilePage"), "ProfilePage");
const ResetPasswordPage = page(() => import("@/pages/ResetPasswordPage"), "ResetPasswordPage");
const RolesPage = page(() => import("@/pages/RolesPage"), "RolesPage");
const ApiKeysPage = page(() => import("@/pages/ApiKeysPage"), "ApiKeysPage");
const PosPage = page(() => import("@/pages/sales/PosPage"), "PosPage");
const RegistersPage = page(() => import("@/pages/sales/RegistersPage"), "RegistersPage");
const SalesPage = page(() => import("@/pages/sales/SalesPage"), "SalesPage");
const ReturnsPage = page(() => import("@/pages/sales/ReturnsPage"), "ReturnsPage");
const PrescriptionsPage = page(() => import("@/pages/sales/PrescriptionsPage"), "PrescriptionsPage");
const SaleDocumentPage = page(() => import("@/pages/sales/SaleDocumentPage"), "SaleDocumentPage");
const SettingsPage = page(() => import("@/pages/SettingsPage"), "SettingsPage");
const UsersPage = page(() => import("@/pages/UsersPage"), "UsersPage");
const OnboardingPage = page(() => import("@/pages/account/OnboardingPage"), "OnboardingPage");
const SubscriptionPage = page(() => import("@/pages/account/SubscriptionPage"), "SubscriptionPage");
const SupportPage = page(() => import("@/pages/account/SupportPage"), "SupportPage");
const BranchesPage = page(() => import("@/pages/branches/BranchesPage"), "BranchesPage");

const AdjustmentsPage = page(() => import("@/pages/stock/AdjustmentsPage"), "AdjustmentsPage");
const BatchesPage = page(() => import("@/pages/stock/BatchesPage"), "BatchesPage");
const ExpiryPage = page(() => import("@/pages/stock/ExpiryPage"), "ExpiryPage");
const InventoryCountsPage = page(() => import("@/pages/stock/InventoryCountsPage"), "InventoryCountsPage");
const OpeningStockPage = page(() => import("@/pages/stock/OpeningStockPage"), "OpeningStockPage");
const StockLevelsPage = page(() => import("@/pages/stock/StockLevelsPage"), "StockLevelsPage");
const StockMovementsPage = page(() => import("@/pages/stock/StockMovementsPage"), "StockMovementsPage");
const TransfersPage = page(() => import("@/pages/stock/TransfersPage"), "TransfersPage");

const BrandsPage = page(() => import("@/pages/catalogue/BrandsPage"), "BrandsPage");
const CatalogueSettingsPage = page(() => import("@/pages/catalogue/CatalogueSettingsPage"), "CatalogueSettingsPage");
const CategoriesPage = page(() => import("@/pages/catalogue/CategoriesPage"), "CategoriesPage");
const ManufacturersPage = page(() => import("@/pages/catalogue/ManufacturersPage"), "ManufacturersPage");
const ProductDetailPage = page(() => import("@/pages/catalogue/ProductDetailPage"), "ProductDetailPage");
const ProductFormPage = page(() => import("@/pages/catalogue/ProductFormPage"), "ProductFormPage");
const ProductLabelPage = page(() => import("@/pages/catalogue/ProductLabelPage"), "ProductLabelPage");
const ProductsPage = page(() => import("@/pages/catalogue/ProductsPage"), "ProductsPage");
const ScanPage = page(() => import("@/pages/scan/ScanPage"), "ScanPage");

const CustomerDetailPage = page(() => import("@/pages/customers/CustomerDetailPage"), "CustomerDetailPage");
const CustomerFormPage = page(() => import("@/pages/customers/CustomerFormPage"), "CustomerFormPage");
const CustomersListPage = page(() => import("@/pages/customers/CustomersListPage"), "CustomersListPage");
const SupplierDetailPage = page(() => import("@/pages/suppliers/SupplierDetailPage"), "SupplierDetailPage");
const SupplierFormPage = page(() => import("@/pages/suppliers/SupplierFormPage"), "SupplierFormPage");
const SuppliersListPage = page(() => import("@/pages/suppliers/SuppliersListPage"), "SuppliersListPage");

const WarehouseDetailPage = page(() => import("@/pages/warehouses/WarehouseDetailPage"), "WarehouseDetailPage");
const WarehousesPage = page(() => import("@/pages/warehouses/WarehousesPage"), "WarehousesPage");

const GoodsReceiptsPage = page(() => import("@/pages/procurement/GoodsReceiptsPage"), "GoodsReceiptsPage");
const PurchaseOrderPrintPage = page(() => import("@/pages/procurement/PurchaseOrderPrintPage"), "PurchaseOrderPrintPage");
const PurchaseOrdersPage = page(() => import("@/pages/procurement/PurchaseOrdersPage"), "PurchaseOrdersPage");
const PurchaseReturnsPage = page(() => import("@/pages/procurement/PurchaseReturnsPage"), "PurchaseReturnsPage");

const BankPage = page(() => import("@/pages/finance/BankPage"), "BankPage");
const CashPage = page(() => import("@/pages/finance/CashPage"), "CashPage");
const ExpensesPage = page(() => import("@/pages/finance/ExpensesPage"), "ExpensesPage");
const PayablesPage = page(() => import("@/pages/finance/PayablesPage"), "PayablesPage");
const PaymentMethodsPage = page(() => import("@/pages/finance/PaymentMethodsPage"), "PaymentMethodsPage");
const PaymentsPage = page(() => import("@/pages/finance/PaymentsPage"), "PaymentsPage");
const ReceiptPage = page(() => import("@/pages/finance/ReceiptPage"), "ReceiptPage");

const ReportGroupPage = page(() => import("@/pages/reports/ReportGroupPage"), "ReportGroupPage");
const ReportsPage = page(() => import("@/pages/reports/ReportsPage"), "ReportsPage");
const ImportPage = page(() => import("@/pages/data-import/ImportPage"), "ImportPage");

/** Une route protégée par permission(s) et, le cas échéant, par une fonctionnalité du plan. */
function guarded(permissions: string[], element: ReactNode, options: { anyOf?: boolean; feature?: string } = {}) {
  const inner = <RequirePermission permissions={permissions} anyOf={options.anyOf}>{element}</RequirePermission>;
  return options.feature ? <RequireFeature feature={options.feature}>{inner}</RequireFeature> : inner;
}

export default function App() {
  return (
    <>
      <UpdateToast />
      <InstallPrompt />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route element={<AuthLayout />}>
            <Route path="/connexion" element={<RedirectIfAuthenticated><LoginPage /></RedirectIfAuthenticated>} />
            <Route path="/mot-de-passe-oublie" element={<RedirectIfAuthenticated><ForgotPasswordPage /></RedirectIfAuthenticated>} />
            <Route path="/reinitialiser-mot-de-passe" element={<RedirectIfAuthenticated><ResetPasswordPage /></RedirectIfAuthenticated>} />
            <Route path="/changer-mot-de-passe" element={<RequireAuth><ChangePasswordPage /></RequireAuth>} />
            <Route path="/bienvenue" element={<RequireAuth><OnboardingPage /></RequireAuth>} />
          </Route>

          <Route element={<RequireAuth><RequireOnboarded><AppLayout /></RequireOnboarded></RequireAuth>}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/profil" element={<ProfilePage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/abonnement" element={<SubscriptionPage />} />
            <Route path="/support" element={<SupportPage />} />

            <Route path="/produits" element={guarded(["products.view"], <ProductsPage />, { feature: "PRODUCTS" })} />
            <Route path="/produits/nouveau" element={guarded(["products.create"], <ProductFormPage />, { feature: "PRODUCTS" })} />
            <Route path="/produits/:id" element={guarded(["products.view"], <ProductDetailPage />, { feature: "PRODUCTS" })} />
            <Route path="/produits/:id/modifier" element={guarded(["products.update"], <ProductFormPage />, { feature: "PRODUCTS" })} />
            <Route path="/produits/:id/etiquette" element={guarded(["products.view"], <ProductLabelPage />, { feature: "PRODUCTS" })} />
            <Route path="/scan" element={guarded(["products.view"], <ScanPage />, { feature: "PRODUCTS" })} />
            <Route path="/categories" element={guarded(["categories.view"], <CategoriesPage />, { feature: "PRODUCTS" })} />
            <Route path="/marques" element={guarded(["brands.view"], <BrandsPage />, { feature: "PRODUCTS" })} />
            <Route path="/fabricants" element={guarded(["manufacturers.view"], <ManufacturersPage />, { feature: "PRODUCTS" })} />
            <Route path="/catalogue/parametres" element={guarded(["settings.view"], <CatalogueSettingsPage />, { feature: "PRODUCTS" })} />

            <Route path="/stocks" element={guarded(["stock.view"], <StockLevelsPage />, { feature: "STOCK" })} />
            <Route path="/stocks/mouvements" element={guarded(["stock.view"], <StockMovementsPage />, { feature: "STOCK" })} />
            <Route path="/stocks/lots" element={guarded(["batches.view"], <BatchesPage />, { feature: "STOCK" })} />
            <Route path="/stocks/ajustements" element={guarded(["stock.view"], <AdjustmentsPage />, { feature: "STOCK" })} />
            <Route path="/stocks/inventaires" element={guarded(["inventory.view"], <InventoryCountsPage />, { feature: "STOCK" })} />
            <Route path="/stocks/stock-initial" element={guarded(["stock.adjust"], <OpeningStockPage />, { feature: "STOCK" })} />
            <Route path="/stocks/transferts" element={guarded(["stock.view"], <TransfersPage />, { feature: "ADVANCED_STOCK" })} />
            <Route path="/stocks/expiration" element={guarded(["expiry.view"], <ExpiryPage />, { feature: "EXPIRY_MANAGEMENT" })} />
            <Route path="/entrepots" element={guarded(["warehouses.view"], <WarehousesPage />, { feature: "STOCK" })} />
            <Route path="/entrepots/:id" element={guarded(["warehouses.view"], <WarehouseDetailPage />, { feature: "STOCK" })} />

            <Route path="/clients" element={guarded(["customers.view"], <CustomersListPage />, { feature: "CUSTOMERS" })} />
            <Route path="/clients/nouveau" element={guarded(["customers.create"], <CustomerFormPage />, { feature: "CUSTOMERS" })} />
            <Route path="/clients/:id" element={guarded(["customers.view"], <CustomerDetailPage />, { feature: "CUSTOMERS" })} />
            <Route path="/clients/:id/modifier" element={guarded(["customers.update"], <CustomerFormPage />, { feature: "CUSTOMERS" })} />

            <Route path="/fournisseurs" element={guarded(["suppliers.view"], <SuppliersListPage />, { feature: "PURCHASES" })} />
            <Route path="/fournisseurs/nouveau" element={guarded(["suppliers.create"], <SupplierFormPage />, { feature: "PURCHASES" })} />
            <Route path="/fournisseurs/:id" element={guarded(["suppliers.view"], <SupplierDetailPage />, { feature: "PURCHASES" })} />
            <Route path="/fournisseurs/:id/modifier" element={guarded(["suppliers.update"], <SupplierFormPage />, { feature: "PURCHASES" })} />
            <Route path="/achats/commandes" element={guarded(["purchase_orders.view"], <PurchaseOrdersPage />, { feature: "PURCHASES" })} />
            <Route path="/achats/commandes/:id/imprimer" element={guarded(["purchase_orders.print"], <PurchaseOrderPrintPage />, { feature: "PURCHASES" })} />
            <Route path="/achats/receptions" element={guarded(["goods_receipts.view"], <GoodsReceiptsPage />, { feature: "PURCHASES" })} />
            <Route path="/achats/retours" element={guarded(["purchase_returns.view"], <PurchaseReturnsPage />, { feature: "RETURNS" })} />

            <Route path="/cles-api" element={guarded(["api_keys.view"], <ApiKeysPage />, { feature: "API" })} />
            <Route path="/caisse" element={guarded(["pos.sell"], <PosPage />, { feature: "POS" })} />
            <Route path="/caisse/postes" element={guarded(["pos.view"], <RegistersPage />, { feature: "POS" })} />
            <Route path="/ordonnances" element={guarded(["prescriptions.view"], <PrescriptionsPage />, { feature: "PRESCRIPTIONS" })} />
            <Route path="/retours" element={guarded(["customer_returns.view"], <ReturnsPage />, { feature: "RETURNS" })} />
            <Route path="/ventes" element={guarded(["sales.view"], <SalesPage />, { feature: "POS" })} />
            <Route path="/ventes/:id/imprimer" element={guarded(["sales.view"], <SaleDocumentPage />, { feature: "POS" })} />
            <Route path="/finance/paiements" element={guarded(["payments.view"], <PaymentsPage />)} />
            <Route path="/finance/paiements/:id/recu" element={guarded(["payments.print"], <ReceiptPage />)} />
            <Route path="/finance/dettes" element={guarded(["payables.view"], <PayablesPage />, { feature: "PURCHASES" })} />
            <Route path="/finance/depenses" element={guarded(["expenses.view"], <ExpensesPage />, { feature: "EXPENSES" })} />
            <Route path="/finance/caisse" element={guarded(["cash.view"], <CashPage />, { feature: "EXPENSES" })} />
            <Route path="/finance/banque" element={guarded(["bank.view"], <BankPage />, { feature: "EXPENSES" })} />
            <Route path="/finance/modes-paiement" element={guarded(["settings.view", "payments.view"], <PaymentMethodsPage />, { anyOf: true })} />

            <Route path="/rapports" element={guarded(["reports.view"], <ReportsPage />, { feature: "BASIC_REPORTS" })} />
            <Route path="/rapports/ventes" element={guarded(["reports.view"], <ReportGroupPage group="ventes" />, { feature: "BASIC_REPORTS" })} />
            <Route path="/rapports/stocks" element={guarded(["reports.view"], <ReportGroupPage group="stocks" />, { feature: "BASIC_REPORTS" })} />
            <Route path="/rapports/finance" element={guarded(["reports.view"], <ReportGroupPage group="finance" />, { feature: "BASIC_REPORTS" })} />
            <Route path="/rapports/achats" element={guarded(["reports.view"], <ReportGroupPage group="achats" />, { feature: "BASIC_REPORTS" })} />

            <Route path="/agences" element={guarded(["branches.view"], <BranchesPage />)} />
            <Route path="/societe" element={guarded(["company.view"], <CompanyPage />)} />
            <Route path="/utilisateurs" element={guarded(["users.view"], <UsersPage />)} />
            <Route path="/roles" element={guarded(["roles.view"], <RolesPage />)} />
            <Route path="/parametres" element={guarded(["settings.view"], <SettingsPage />)} />
            <Route path="/audit" element={guarded(["audit.view"], <AuditPage />, { feature: "AUDIT_LOG" })} />
            <Route path="/importation" element={guarded(["data_import.view"], <ImportPage />, { feature: "DATA_IMPORT" })} />
            <Route path="/interdit" element={<ForbiddenPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
