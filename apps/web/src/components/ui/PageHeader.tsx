import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";

/** Segment d'URL → clé de navigation déjà utilisée dans la barre latérale. */
const SEGMENT_LABELS: Record<string, string> = {
  catalogue: "nav.catalogue",
  produits: "nav.products",
  categories: "nav.categories",
  marques: "nav.brands",
  fabricants: "nav.manufacturers",
  fournisseurs: "nav.suppliers",
  clients: "nav.customers",
  approvisionnement: "nav.procurement",
  demandes: "nav.purchaseRequests",
  devis: "nav.quotations",
  commandes: "nav.orders",
  receptions: "nav.receipts",
  importations: "nav.imports",
  entrepots: "nav.warehouses",
  stocks: "nav.stock",
  mouvements: "nav.movements",
  transferts: "nav.transfers",
  inventaires: "nav.inventories",
  ajustements: "nav.adjustments",
  "stock-initial": "nav.openingStock",
  expiration: "nav.expiry",
  lots: "nav.batches",
  ventes: "nav.sales",
  factures: "nav.invoices",
  avoirs: "nav.creditNotes",
  tarifs: "nav.pricing",
  document: "sales.common.document",
  retours: "nav.returns",
  livraisons: "nav.deliveries",
  tournee: "nav.route",
  logistique: "nav.logistics",
  chauffeurs: "nav.drivers",
  vehicules: "nav.vehicles",
  commerciaux: "nav.salesReps",
  "mon-espace": "nav.mySpace",
  visites: "nav.visits",
  prospects: "nav.prospects",
  finance: "nav.finance",
  creances: "nav.receivables",
  dettes: "nav.payables",
  paiements: "nav.payments",
  depenses: "nav.expenses",
  comptabilite: "nav.accounting",
  caisse: "nav.cash",
  banque: "nav.bank",
  "modes-paiement": "nav.paymentMethods",
  releve: "finance.statement.title",
  recu: "finance.receipt.title",
  reglementation: "nav.regulatory",
  rappels: "regulatory.recalls.title",
  conformite: "regulatory.compliance.title",
  workflows: "approvals.workflows.title",
  rapports: "nav.reports",
  achats: "nav.procurement",
  utilisateurs: "nav.users",
  roles: "nav.roles",
  audit: "nav.audit",
  parametres: "nav.settings",
  societe: "nav.company",
  systeme: "nav.system",
  importation: "nav.dataImport",
  scan: "nav.scan",
  etiquette: "catalogue.label.breadcrumb",
  portail: "nav.portal",
  profil: "nav.profile",
  notifications: "nav.notifications",
  approbations: "nav.approvals",
  "taux-de-change": "nav.exchangeRates",
  imprimer: "procurement.orders.print",
  nouveau: "common.new",
  modifier: "common.edit",
};

export function Breadcrumbs({ trailing }: { trailing?: string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const segments = pathname.split("/").filter(Boolean);
  const crumbs: { label: string; to?: string }[] = [{ label: t("nav.dashboard"), to: "/" }];
  let path = "";
  for (const segment of segments) {
    path += `/${segment}`;
    const key = SEGMENT_LABELS[segment];
    if (!key) continue;
    crumbs.push({ label: t(key), to: path });
  }
  if (trailing) crumbs.push({ label: trailing });
  if (crumbs.length < 2) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-2 print:hidden">
      <ol className="text-ink-500 flex flex-wrap items-center gap-1 text-[13px]">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
              {index > 0 ? <ChevronRight className="text-ink-300 size-3.5 shrink-0 rtl:rotate-180" aria-hidden /> : null}
              {last || !crumb.to ? (
                <span className="text-ink-700 font-semibold" aria-current="page">
                  {crumb.label}
                </span>
              ) : (
                <Link to={crumb.to} className="hover:text-brand-700 transition-colors">
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function PageHeader({ title, subtitle, actions, trail, breadcrumbs = true }: { title: string; subtitle?: string; actions?: ReactNode; trail?: string; breadcrumbs?: boolean }) {
  return (
    <header className="mb-5">
      {breadcrumbs ? <Breadcrumbs trailing={trail} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-ink-900 text-xl font-bold tracking-tight">{title}</h1>
          {subtitle ? <p className="text-ink-500 mt-0.5 text-sm">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

/** Les vues d'un module, en bandeau d'onglets aux couleurs Afrique Pharma. */
export function PageTabs<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; count?: number }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="bg-brand-600 flex flex-wrap items-end gap-0.5 rounded-t-xl px-1.5 pt-1.5">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`flex items-center gap-2 rounded-t-lg px-4 py-2 text-[13px] font-semibold transition-colors ${active ? "bg-surface text-brand-700" : "text-white/85 hover:bg-white/15 hover:text-white"}`}
          >
            {option.label}
            {option.count != null ? <span className={`tabular rounded-full px-1.5 py-0.5 text-[11px] ${active ? "bg-brand-50 text-brand-700" : "bg-white/20 text-white"}`}>{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`card rounded-t-none ${className}`}>{children}</div>;
}
