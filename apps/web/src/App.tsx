import { lazy, Suspense } from "react";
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
import { RedirectIfAuthenticated, RequireAuth, RequireInternal, RequirePermission, RequirePortal } from "@/routes/guards";

/**
 * Chaque page est un morceau de bundle chargé à la première visite : le premier
 * écran ne paie que la coquille, la connexion et le tableau de bord.
 */
const AuditPage = lazy(() => import("@/pages/AuditPage").then((m) => ({ default: m.AuditPage })));
const ChangePasswordPage = lazy(() => import("@/pages/ChangePasswordPage").then((m) => ({ default: m.ChangePasswordPage })));
const CompanyPage = lazy(() => import("@/pages/CompanyPage").then((m) => ({ default: m.CompanyPage })));
const ForgotPasswordPage = lazy(() => import("@/pages/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })));
const NotificationsPage = lazy(() => import("@/pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage })));
const ProfilePage = lazy(() => import("@/pages/ProfilePage").then((m) => ({ default: m.ProfilePage })));
const ResetPasswordPage = lazy(() => import("@/pages/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })));
const RolesPage = lazy(() => import("@/pages/RolesPage").then((m) => ({ default: m.RolesPage })));
const SettingsPage = lazy(() => import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const AdjustmentsPage = lazy(() => import("@/pages/stock/AdjustmentsPage").then((m) => ({ default: m.AdjustmentsPage })));
const BatchesPage = lazy(() => import("@/pages/stock/BatchesPage").then((m) => ({ default: m.BatchesPage })));
const ExpiryPage = lazy(() => import("@/pages/stock/ExpiryPage").then((m) => ({ default: m.ExpiryPage })));
const InventoryCountsPage = lazy(() => import("@/pages/stock/InventoryCountsPage").then((m) => ({ default: m.InventoryCountsPage })));
const OpeningStockPage = lazy(() => import("@/pages/stock/OpeningStockPage").then((m) => ({ default: m.OpeningStockPage })));
const StockLevelsPage = lazy(() => import("@/pages/stock/StockLevelsPage").then((m) => ({ default: m.StockLevelsPage })));
const StockMovementsPage = lazy(() => import("@/pages/stock/StockMovementsPage").then((m) => ({ default: m.StockMovementsPage })));
const TransfersPage = lazy(() => import("@/pages/stock/TransfersPage").then((m) => ({ default: m.TransfersPage })));
const SystemPage = lazy(() => import("@/pages/SystemPage").then((m) => ({ default: m.SystemPage })));
const UsersPage = lazy(() => import("@/pages/UsersPage").then((m) => ({ default: m.UsersPage })));
const BrandsPage = lazy(() => import("@/pages/catalogue/BrandsPage").then((m) => ({ default: m.BrandsPage })));
const CatalogueSettingsPage = lazy(() => import("@/pages/catalogue/CatalogueSettingsPage").then((m) => ({ default: m.CatalogueSettingsPage })));
const CategoriesPage = lazy(() => import("@/pages/catalogue/CategoriesPage").then((m) => ({ default: m.CategoriesPage })));
const ManufacturersPage = lazy(() => import("@/pages/catalogue/ManufacturersPage").then((m) => ({ default: m.ManufacturersPage })));
const ProductDetailPage = lazy(() => import("@/pages/catalogue/ProductDetailPage").then((m) => ({ default: m.ProductDetailPage })));
const ProductFormPage = lazy(() => import("@/pages/catalogue/ProductFormPage").then((m) => ({ default: m.ProductFormPage })));
const ProductsPage = lazy(() => import("@/pages/catalogue/ProductsPage").then((m) => ({ default: m.ProductsPage })));
const CustomerDetailPage = lazy(() => import("@/pages/customers/CustomerDetailPage").then((m) => ({ default: m.CustomerDetailPage })));
const CustomerFormPage = lazy(() => import("@/pages/customers/CustomerFormPage").then((m) => ({ default: m.CustomerFormPage })));
const CustomersListPage = lazy(() => import("@/pages/customers/CustomersListPage").then((m) => ({ default: m.CustomersListPage })));
const MySpacePage = lazy(() => import("@/pages/sales-reps/MySpacePage").then((m) => ({ default: m.MySpacePage })));
const ProspectsPage = lazy(() => import("@/pages/sales-reps/ProspectsPage").then((m) => ({ default: m.ProspectsPage })));
const SalesRepsPage = lazy(() => import("@/pages/sales-reps/SalesRepsPage").then((m) => ({ default: m.SalesRepsPage })));
const VisitsPage = lazy(() => import("@/pages/sales-reps/VisitsPage").then((m) => ({ default: m.VisitsPage })));
const SupplierDetailPage = lazy(() => import("@/pages/suppliers/SupplierDetailPage").then((m) => ({ default: m.SupplierDetailPage })));
const SupplierFormPage = lazy(() => import("@/pages/suppliers/SupplierFormPage").then((m) => ({ default: m.SupplierFormPage })));
const SuppliersListPage = lazy(() => import("@/pages/suppliers/SuppliersListPage").then((m) => ({ default: m.SuppliersListPage })));
const CreditNotesPage = lazy(() => import("@/pages/sales/CreditNotesPage").then((m) => ({ default: m.CreditNotesPage })));
const InvoicesPage = lazy(() => import("@/pages/sales/InvoicesPage").then((m) => ({ default: m.InvoicesPage })));
const PricingPage = lazy(() => import("@/pages/sales/PricingPage").then((m) => ({ default: m.PricingPage })));
const QuotationsPage = lazy(() => import("@/pages/sales/QuotationsPage").then((m) => ({ default: m.QuotationsPage })));
const SalesDocumentPage = lazy(() => import("@/pages/sales/SalesDocumentPage").then((m) => ({ default: m.SalesDocumentPage })));
const SalesOrdersPage = lazy(() => import("@/pages/sales/SalesOrdersPage").then((m) => ({ default: m.SalesOrdersPage })));
const SalesReturnsPage = lazy(() => import("@/pages/sales/SalesReturnsPage").then((m) => ({ default: m.SalesReturnsPage })));
const WarehouseDetailPage = lazy(() => import("@/pages/warehouses/WarehouseDetailPage").then((m) => ({ default: m.WarehouseDetailPage })));
const WarehousesPage = lazy(() => import("@/pages/warehouses/WarehousesPage").then((m) => ({ default: m.WarehousesPage })));
const DeliveriesPage = lazy(() => import("@/pages/deliveries/DeliveriesPage").then((m) => ({ default: m.DeliveriesPage })));
const DeliveryDetailPage = lazy(() => import("@/pages/deliveries/DeliveryDetailPage").then((m) => ({ default: m.DeliveryDetailPage })));
const DriverHome = lazy(() => import("@/pages/deliveries/DriverHome").then((m) => ({ default: m.DriverHome })));
const DriverRoutePage = lazy(() => import("@/pages/deliveries/DriverRoutePage").then((m) => ({ default: m.DriverRoutePage })));
const DriversPage = lazy(() => import("@/pages/deliveries/DriversPage").then((m) => ({ default: m.DriversPage })));
const VehiclesPage = lazy(() => import("@/pages/deliveries/VehiclesPage").then((m) => ({ default: m.VehiclesPage })));
const VerifyProductPage = lazy(() => import("@/pages/catalogue/VerifyProductPage").then((m) => ({ default: m.VerifyProductPage })));
const VerifyDeliveryPage = lazy(() => import("@/pages/deliveries/VerifyDeliveryPage").then((m) => ({ default: m.VerifyDeliveryPage })));
const ExchangeRatesPage = lazy(() => import("@/pages/procurement/ExchangeRatesPage").then((m) => ({ default: m.ExchangeRatesPage })));
const GoodsReceiptsPage = lazy(() => import("@/pages/procurement/GoodsReceiptsPage").then((m) => ({ default: m.GoodsReceiptsPage })));
const ImportsPage = lazy(() => import("@/pages/procurement/ImportsPage").then((m) => ({ default: m.ImportsPage })));
const PurchaseOrderPrintPage = lazy(() => import("@/pages/procurement/PurchaseOrderPrintPage").then((m) => ({ default: m.PurchaseOrderPrintPage })));
const PurchaseOrdersPage = lazy(() => import("@/pages/procurement/PurchaseOrdersPage").then((m) => ({ default: m.PurchaseOrdersPage })));
const PurchaseRequestsPage = lazy(() => import("@/pages/procurement/PurchaseRequestsPage").then((m) => ({ default: m.PurchaseRequestsPage })));
const PurchaseReturnsPage = lazy(() => import("@/pages/procurement/PurchaseReturnsPage").then((m) => ({ default: m.PurchaseReturnsPage })));
const SupplierQuotationsPage = lazy(() => import("@/pages/procurement/SupplierQuotationsPage").then((m) => ({ default: m.SupplierQuotationsPage })));
const ApprovalsPage = lazy(() => import("@/pages/approvals/ApprovalsPage").then((m) => ({ default: m.ApprovalsPage })));
const WorkflowsPage = lazy(() => import("@/pages/approvals/WorkflowsPage").then((m) => ({ default: m.WorkflowsPage })));
const CompliancePage = lazy(() => import("@/pages/regulatory/CompliancePage").then((m) => ({ default: m.CompliancePage })));
const RecallsPage = lazy(() => import("@/pages/regulatory/RecallsPage").then((m) => ({ default: m.RecallsPage })));
const RegulatoryPage = lazy(() => import("@/pages/regulatory/RegulatoryPage").then((m) => ({ default: m.RegulatoryPage })));
const ReportGroupPage = lazy(() => import("@/pages/reports/ReportGroupPage").then((m) => ({ default: m.ReportGroupPage })));
const ReportsPage = lazy(() => import("@/pages/reports/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const ImportPage = lazy(() => import("@/pages/data-import/ImportPage").then((m) => ({ default: m.ImportPage })));
const ProductLabelPage = lazy(() => import("@/pages/catalogue/ProductLabelPage").then((m) => ({ default: m.ProductLabelPage })));
const PortalCataloguePage = lazy(() => import("@/pages/portal/PortalCataloguePage").then((m) => ({ default: m.PortalCataloguePage })));
const PortalDeliveriesPage = lazy(() => import("@/pages/portal/PortalDeliveriesPage").then((m) => ({ default: m.PortalDeliveriesPage })));
const PortalDeliveryDetailPage = lazy(() => import("@/pages/portal/PortalDeliveriesPage").then((m) => ({ default: m.PortalDeliveryDetailPage })));
const PortalHomePage = lazy(() => import("@/pages/portal/PortalHomePage").then((m) => ({ default: m.PortalHomePage })));
const PortalInvoiceDocumentPage = lazy(() => import("@/pages/portal/PortalInvoicesPage").then((m) => ({ default: m.PortalInvoiceDocumentPage })));
const PortalInvoicesPage = lazy(() => import("@/pages/portal/PortalInvoicesPage").then((m) => ({ default: m.PortalInvoicesPage })));
const PortalLayout = lazy(() => import("@/pages/portal/PortalLayout").then((m) => ({ default: m.PortalLayout })));
const PortalOrderDetailPage = lazy(() => import("@/pages/portal/PortalOrdersPage").then((m) => ({ default: m.PortalOrderDetailPage })));
const PortalOrdersPage = lazy(() => import("@/pages/portal/PortalOrdersPage").then((m) => ({ default: m.PortalOrdersPage })));
const PortalStatementPage = lazy(() => import("@/pages/portal/PortalStatementPage").then((m) => ({ default: m.PortalStatementPage })));
const ScanPage = lazy(() => import("@/pages/scan/ScanPage").then((m) => ({ default: m.ScanPage })));
const AccountingPage = lazy(() => import("@/pages/accounting/AccountingPage").then((m) => ({ default: m.AccountingPage })));
const BankPage = lazy(() => import("@/pages/finance/BankPage").then((m) => ({ default: m.BankPage })));
const CashPage = lazy(() => import("@/pages/finance/CashPage").then((m) => ({ default: m.CashPage })));
const ExpensesPage = lazy(() => import("@/pages/finance/ExpensesPage").then((m) => ({ default: m.ExpensesPage })));
const PayablesPage = lazy(() => import("@/pages/finance/PayablesPage").then((m) => ({ default: m.PayablesPage })));
const PaymentMethodsPage = lazy(() => import("@/pages/finance/PaymentMethodsPage").then((m) => ({ default: m.PaymentMethodsPage })));
const PaymentsPage = lazy(() => import("@/pages/finance/PaymentsPage").then((m) => ({ default: m.PaymentsPage })));
const ReceiptPage = lazy(() => import("@/pages/finance/ReceiptPage").then((m) => ({ default: m.ReceiptPage })));
const ReceivablesPage = lazy(() => import("@/pages/finance/ReceivablesPage").then((m) => ({ default: m.ReceivablesPage })));
const StatementPage = lazy(() => import("@/pages/finance/StatementPage").then((m) => ({ default: m.StatementPage })));

function guarded(permissions: string[], element: React.ReactNode, anyOf = false) {
  return <RequirePermission permissions={permissions} anyOf={anyOf}>{element}</RequirePermission>;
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
        <Route path="/verification/produit/:qrToken" element={<VerifyProductPage />} />
        <Route path="/verification/:qrToken" element={<VerifyDeliveryPage />} />
      </Route>

      <Route element={<RequireAuth><RequirePortal><PortalLayout /></RequirePortal></RequireAuth>}>
        <Route path="/portail" element={<PortalHomePage />} />
        <Route path="/portail/catalogue" element={<PortalCataloguePage />} />
        <Route path="/portail/commandes" element={<PortalOrdersPage />} />
        <Route path="/portail/commandes/:id" element={<PortalOrderDetailPage />} />
        <Route path="/portail/livraisons" element={<PortalDeliveriesPage />} />
        <Route path="/portail/livraisons/:id" element={<PortalDeliveryDetailPage />} />
        <Route path="/portail/factures" element={<PortalInvoicesPage />} />
        <Route path="/portail/factures/:id" element={<PortalInvoiceDocumentPage />} />
        <Route path="/portail/releve" element={<PortalStatementPage />} />
      </Route>

      <Route element={<RequireAuth><RequireInternal><AppLayout /></RequireInternal></RequireAuth>}>
        <Route path="/" element={<DriverHome />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/profil" element={<ProfilePage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/produits" element={guarded(["products.view"], <ProductsPage />)} />
        <Route path="/produits/nouveau" element={guarded(["products.create"], <ProductFormPage />)} />
        <Route path="/produits/:id" element={guarded(["products.view"], <ProductDetailPage />)} />
        <Route path="/produits/:id/modifier" element={guarded(["products.update"], <ProductFormPage />)} />
        <Route path="/produits/:id/etiquette" element={guarded(["products.view"], <ProductLabelPage />)} />
        <Route path="/scan" element={guarded(["products.view"], <ScanPage />)} />
        <Route path="/categories" element={guarded(["categories.view"], <CategoriesPage />)} />
        <Route path="/marques" element={guarded(["brands.view"], <BrandsPage />)} />
        <Route path="/fabricants" element={guarded(["manufacturers.view"], <ManufacturersPage />)} />
        <Route path="/catalogue/parametres" element={guarded(["settings.view"], <CatalogueSettingsPage />)} />
        <Route path="/fournisseurs" element={guarded(["suppliers.view"], <SuppliersListPage />)} />
        <Route path="/fournisseurs/nouveau" element={guarded(["suppliers.create"], <SupplierFormPage />)} />
        <Route path="/fournisseurs/:id" element={guarded(["suppliers.view"], <SupplierDetailPage />)} />
        <Route path="/fournisseurs/:id/modifier" element={guarded(["suppliers.update"], <SupplierFormPage />)} />
        <Route path="/utilisateurs" element={guarded(["users.view"], <UsersPage />)} />
        <Route path="/roles" element={guarded(["roles.view"], <RolesPage />)} />
        <Route path="/permissions" element={guarded(["roles.view"], <RolesPage />)} />
        <Route path="/clients" element={guarded(["customers.view"], <CustomersListPage />)} />
        <Route path="/clients/nouveau" element={guarded(["customers.create"], <CustomerFormPage />)} />
        <Route path="/clients/:id" element={guarded(["customers.view"], <CustomerDetailPage />)} />
        <Route path="/clients/:id/modifier" element={guarded(["customers.update"], <CustomerFormPage />)} />
        <Route path="/ventes/devis" element={guarded(["sales_quotations.view"], <QuotationsPage />)} />
        <Route path="/ventes/devis/:id/document" element={guarded(["sales_quotations.print"], <SalesDocumentPage kind="quotation" />)} />
        <Route path="/ventes/commandes" element={guarded(["sales_orders.view"], <SalesOrdersPage />)} />
        <Route path="/ventes/commandes/:id/document" element={guarded(["sales_orders.print"], <SalesDocumentPage kind="order" />)} />
        <Route path="/ventes/factures" element={guarded(["receivables.view"], <InvoicesPage />)} />
        <Route path="/ventes/factures/:id/document" element={guarded(["receivables.print"], <SalesDocumentPage kind="invoice" />)} />
        <Route path="/ventes/avoirs" element={guarded(["receivables.view"], <CreditNotesPage />)} />
        <Route path="/ventes/avoirs/:id/document" element={guarded(["receivables.print"], <SalesDocumentPage kind="creditNote" />)} />
        <Route path="/ventes/retours" element={guarded(["sales_returns.view"], <SalesReturnsPage />)} />
        <Route path="/ventes/tarifs" element={guarded(["sales_orders.view"], <PricingPage />)} />
        <Route path="/commerciaux" element={guarded(["sales_reps.view"], <SalesRepsPage />)} />
        <Route path="/commerciaux/mon-espace" element={guarded(["sales_reps.view"], <MySpacePage />)} />
        <Route path="/commerciaux/visites" element={guarded(["sales_reps.view"], <VisitsPage />)} />
        <Route path="/commerciaux/prospects" element={guarded(["sales_reps.view"], <ProspectsPage />)} />
        <Route path="/finance/creances" element={guarded(["receivables.view"], <ReceivablesPage />)} />
        <Route path="/finance/creances/:customerId/releve" element={guarded(["receivables.print"], <StatementPage />)} />
        <Route path="/finance/dettes" element={guarded(["payables.view"], <PayablesPage />)} />
        <Route path="/finance/paiements" element={guarded(["payments.view"], <PaymentsPage />)} />
        <Route path="/finance/paiements/:id/recu" element={guarded(["payments.print"], <ReceiptPage />)} />
        <Route path="/finance/depenses" element={guarded(["expenses.view"], <ExpensesPage />)} />
        <Route path="/finance/caisse" element={guarded(["cash.view"], <CashPage />)} />
        <Route path="/finance/banque" element={guarded(["bank.view"], <BankPage />)} />
        <Route path="/finance/modes-paiement" element={guarded(["settings.view", "payments.view"], <PaymentMethodsPage />, true)} />
        <Route path="/finance/comptabilite" element={guarded(["accounting.view"], <AccountingPage />)} />
        <Route path="/livraisons" element={guarded(["deliveries.view"], <DeliveriesPage />)} />
        <Route path="/livraisons/tournee" element={guarded(["deliveries.view"], <DriverRoutePage />)} />
        <Route path="/livraisons/:id" element={guarded(["deliveries.view"], <DeliveryDetailPage />)} />
        <Route path="/logistique/chauffeurs" element={guarded(["deliveries.view"], <DriversPage />)} />
        <Route path="/logistique/vehicules" element={guarded(["deliveries.view"], <VehiclesPage />)} />
        <Route path="/entrepots" element={guarded(["warehouses.view"], <WarehousesPage />)} />
        <Route path="/entrepots/:id" element={guarded(["warehouses.view"], <WarehouseDetailPage />)} />
        <Route path="/societe" element={guarded(["company.view"], <CompanyPage />)} />
        <Route path="/stocks" element={guarded(["stock.view"], <StockLevelsPage />)} />
        <Route path="/stocks/mouvements" element={guarded(["stock.view"], <StockMovementsPage />)} />
        <Route path="/stocks/lots" element={guarded(["batches.view"], <BatchesPage />)} />
        <Route path="/stocks/transferts" element={guarded(["stock.view"], <TransfersPage />)} />
        <Route path="/stocks/ajustements" element={guarded(["stock.view"], <AdjustmentsPage />)} />
        <Route path="/stocks/inventaires" element={guarded(["stock.view"], <InventoryCountsPage />)} />
        <Route path="/stocks/expiration" element={guarded(["expiry.view"], <ExpiryPage />)} />
        <Route path="/stocks/stock-initial" element={guarded(["stock.adjust"], <OpeningStockPage />)} />
        <Route path="/approvisionnement/demandes" element={guarded(["purchase_requests.view"], <PurchaseRequestsPage />)} />
        <Route path="/approvisionnement/devis" element={guarded(["supplier_quotations.view"], <SupplierQuotationsPage />)} />
        <Route path="/approvisionnement/commandes" element={guarded(["purchase_orders.view"], <PurchaseOrdersPage />)} />
        <Route path="/approvisionnement/commandes/:id/imprimer" element={guarded(["purchase_orders.print"], <PurchaseOrderPrintPage />)} />
        <Route path="/approvisionnement/receptions" element={guarded(["goods_receipts.view"], <GoodsReceiptsPage />)} />
        <Route path="/approvisionnement/importations" element={guarded(["imports.view"], <ImportsPage />)} />
        <Route path="/approvisionnement/retours" element={guarded(["purchase_returns.view"], <PurchaseReturnsPage />)} />
        <Route path="/reglementation" element={guarded(["regulatory.view"], <RegulatoryPage />)} />
        <Route path="/reglementation/rappels" element={guarded(["regulatory.view"], <RecallsPage />)} />
        <Route path="/reglementation/conformite" element={guarded(["regulatory.view"], <CompliancePage />)} />
        <Route path="/rapports" element={guarded(["reports.view"], <ReportsPage />)} />
        <Route path="/rapports/ventes" element={guarded(["reports.view"], <ReportGroupPage group="ventes" />)} />
        <Route path="/rapports/stocks" element={guarded(["reports.view"], <ReportGroupPage group="stocks" />)} />
        <Route path="/rapports/finance" element={guarded(["reports.view"], <ReportGroupPage group="finance" />)} />
        <Route path="/rapports/achats" element={guarded(["reports.view"], <ReportGroupPage group="achats" />)} />
        <Route path="/rapports/expiration" element={guarded(["reports.view"], <ReportGroupPage group="stocks" only="stocks/expiration" />)} />
        <Route path="/approbations" element={guarded(["approvals.view"], <ApprovalsPage />)} />
        <Route path="/approbations/workflows" element={guarded(["approvals.manage"], <WorkflowsPage />)} />
        <Route path="/parametres/taux-de-change" element={guarded(["settings.view"], <ExchangeRatesPage />)} />
        <Route path="/parametres" element={guarded(["settings.view"], <SettingsPage />)} />
        <Route path="/audit" element={guarded(["audit.view"], <AuditPage />)} />
        <Route path="/systeme" element={guarded(["backups.view"], <SystemPage />)} />
        <Route path="/importation" element={guarded(["data_import.view"], <ImportPage />)} />
        <Route path="/interdit" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      </Routes>
      </Suspense>
    </>
  );
}
