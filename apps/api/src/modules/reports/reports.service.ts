import { Injectable } from "@nestjs/common";
import { REPORT_CATALOGUE, findReport, type ReportDefinition, type ReportFilterKey, type ReportPayload, type ReportQuery } from "@technova/shared";
import { recordAudit, type AuditActor } from "../../core/audit.js";
import { assertBranchAccess, assertWarehouseAccess } from "../../core/branches.js";
import type { RequestActor } from "../../core/context.js";
import { prisma, transaction } from "../../core/db.js";
import { NotFoundError } from "../../core/errors.js";
import { SettingsService } from "../settings/settings.service.js";
import { ReportExportService, type ReportFile } from "./report-export.service.js";
import { totalsOf, type ScopedQuery } from "./reports.common.js";
import * as finance from "./reports.finance.js";
import * as procurement from "./reports.procurement.js";
import * as sales from "./reports.sales.js";
import * as stock from "./reports.stock.js";
import type { ReportBody } from "./reports.types.js";

/**
 * Le service des rapports.
 *
 * Chaque rapport est une fonction qui rend des colonnes typées et des lignes ;
 * le service ajoute l'enveloppe commune — titre, période, filtres résolus en
 * libellés, ligne de totaux, devise — et, pour un export, passe le tout à
 * l'exportateur générique. Le catalogue est la seule liste : le menu du client
 * en est construit, et un slug absent du catalogue n'existe pas.
 *
 * Un utilisateur limité à certaines agences ne voit, dans chaque rapport, que
 * leurs ventes, leur stock et leurs dépenses ; demander une autre agence est
 * refusé (403), pas vidé en silence.
 */

/** Le titre français d'un rapport : c'est lui que porte le fichier exporté. */
const TITLES: Record<string, string> = {
  "ventes/journalieres": "Ventes journalières",
  "ventes/mensuelles": "Ventes mensuelles",
  "ventes/par-produit": "Ventes par produit",
  "ventes/par-client": "Ventes par client",
  "ventes/par-caissier": "Ventes par caissier",
  "ventes/par-categorie": "Ventes par catégorie",
  "ventes/par-agence": "Ventes par agence",
  "ventes/par-mode-paiement": "Ventes par mode de paiement",
  "ventes/retours": "Retours clients",
  "stocks/etat": "État du stock",
  "stocks/valorisation": "Valorisation du stock",
  "stocks/mouvements": "Mouvements de stock",
  "stocks/lots": "Lots en stock",
  "stocks/expiration": "Expiration des lots",
  "stocks/faible": "Stock faible et ruptures",
  "stocks/rotation-lente": "Rotation lente",
  "stocks/dormant": "Stock dormant",
  "stocks/rotation": "Taux de rotation",
  "finance/creances": "Créances clients",
  "finance/dettes": "Dettes fournisseurs",
  "finance/encaissements": "Encaissements",
  "finance/depenses": "Dépenses",
  "finance/resultat": "Compte de résultat",
  "finance/tresorerie": "Trésorerie",
  "finance/marge": "Marge brute",
  "achats/commandes": "Commandes fournisseurs",
  "achats/par-fournisseur": "Achats par fournisseur",
  "achats/produits-achetes": "Produits achetés",
  "achats/performance-fournisseurs": "Performance des fournisseurs",
};

type ReportRunner = (tenantId: string, query: ScopedQuery, context: { slowMovingDays: number }) => Promise<ReportBody>;

/** Une entrée par rapport : le slug appelle sa fonction, rien d'autre. */
const RUNNERS: Record<string, ReportRunner> = {
  "ventes/journalieres": (c, qy) => sales.salesDaily(c, qy),
  "ventes/mensuelles": (c, qy) => sales.salesMonthly(c, qy),
  "ventes/par-produit": (c, qy) => sales.salesByProduct(c, qy),
  "ventes/par-client": (c, qy) => sales.salesByCustomer(c, qy),
  "ventes/par-caissier": (c, qy) => sales.salesByCashier(c, qy),
  "ventes/par-categorie": (c, qy) => sales.salesByCategory(c, qy),
  "ventes/par-agence": (c, qy) => sales.salesByBranch(c, qy),
  "ventes/par-mode-paiement": (c, qy) => sales.salesByPaymentMethod(c, qy),
  "ventes/retours": (c, qy) => sales.customerReturns(c, qy),

  "stocks/etat": (c, qy) => stock.stockStatus(c, qy),
  "stocks/valorisation": (c, qy) => stock.stockValuation(c, qy),
  "stocks/mouvements": (c, qy) => stock.stockMovements(c, qy),
  "stocks/lots": (c, qy) => stock.stockBatches(c, qy),
  "stocks/expiration": (c, qy) => stock.stockExpiry(c, qy),
  "stocks/faible": (c, qy) => stock.stockLow(c, qy),
  "stocks/rotation-lente": (c, qy, ctx) => stock.stockSlowMoving(c, qy, ctx.slowMovingDays),
  "stocks/dormant": (c, qy) => stock.stockDormant(c, qy),
  "stocks/rotation": (c, qy) => stock.stockTurnover(c, qy),

  "finance/creances": (c, qy) => finance.receivables(c, qy),
  "finance/dettes": (c, qy) => finance.payables(c, qy),
  "finance/encaissements": (c, qy) => finance.collections(c, qy),
  "finance/depenses": (c, qy) => finance.expenses(c, qy),
  "finance/resultat": (c, qy) => finance.profitAndLoss(c, qy),
  "finance/tresorerie": (c, qy) => finance.treasury(c, qy),
  "finance/marge": (c, qy) => finance.margin(c, qy),

  "achats/commandes": (c, qy) => procurement.purchaseOrders(c, qy),
  "achats/par-fournisseur": (c, qy) => procurement.purchasesBySupplier(c, qy),
  "achats/produits-achetes": (c, qy) => procurement.purchasedProducts(c, qy),
  "achats/performance-fournisseurs": (c, qy) => procurement.supplierPerformance(c, qy),
};

@Injectable()
export class ReportsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly exporter: ReportExportService,
  ) {}

  /** La liste des rapports disponibles : de quoi construire le menu du client. */
  catalogue() {
    return {
      groups: ["ventes", "stocks", "finance", "achats"].map((group) => ({
        group,
        reports: REPORT_CATALOGUE.filter((r) => r.group === group).map((r) => ({ ...r, title: TITLES[r.slug] ?? r.slug })),
      })),
      reports: REPORT_CATALOGUE.map((r) => ({ ...r, title: TITLES[r.slug] ?? r.slug })),
    };
  }

  async run(actor: RequestActor, slug: string, query: ReportQuery): Promise<ReportPayload> {
    const definition = findReport(slug);
    const runner = RUNNERS[slug];
    if (!definition || !runner) throw new NotFoundError("Rapport");

    // Les agences visibles : celle demandée (si permise), sinon toutes celles de l'utilisateur.
    assertBranchAccess(actor, query.branchId);
    if (query.warehouseId) await assertWarehouseAccess(prisma, actor, query.warehouseId);
    const scoped: ScopedQuery = { ...query, branchIds: query.branchId ? [query.branchId] : actor.branchIds };

    const [slowMovingDays, company, appliedFilters] = await Promise.all([
      this.settings.getNumber(prisma, actor.tenantId, "stock.slowMovingDays"),
      prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { currency: true } }),
      this.resolveFilters(actor.tenantId, definition, query),
    ]);

    const body = await runner(actor.tenantId, scoped, { slowMovingDays });
    return {
      slug,
      group: definition.group,
      titleKey: definition.titleKey,
      title: TITLES[slug] ?? slug,
      period: { from: query.from, to: query.to },
      appliedFilters,
      columns: body.columns,
      rows: body.rows,
      totals: body.totals ?? totalsOf(body.rows, body.columns),
      chart: body.chart ?? null,
      currency: company?.currency ?? "XAF",
      rowCount: body.rows.length,
      generatedAt: new Date().toISOString(),
    };
  }

  /** Un export est une lecture qui sort de la maison : il laisse une trace `EXPORT`. */
  async export(actor: RequestActor, slug: string, query: ReportQuery, auditor: AuditActor): Promise<ReportFile> {
    const format = query.format === "xlsx" || query.format === "pdf" ? query.format : "csv";
    const report = await this.run(actor, slug, query);
    const company = format === "pdf" ? await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, legalName: true } }) : null;
    const file = await this.exporter.build(report, format, { companyName: company?.legalName || company?.name, generatedBy: actor.fullName });
    await transaction((tx) =>
      recordAudit(tx, auditor, {
        action: "EXPORT",
        module: "reports",
        entityType: "report",
        entityId: undefined,
        summary: `Export ${format.toUpperCase()} du rapport « ${report.title} » (${report.period.from} → ${report.period.to}) : ${report.rowCount} ligne(s)`,
        after: { slug, format, from: report.period.from, to: report.period.to, rows: report.rowCount },
      }),
    );
    return file;
  }

  /**
   * Les filtres réellement appliqués, rendus lisibles : « Entrepôt : Dépôt
   * central » plutôt qu'un identifiant. L'en-tête d'impression et celui du
   * fichier exporté les reprennent tels quels.
   */
  private async resolveFilters(tenantId: string, definition: ReportDefinition, query: ReportQuery): Promise<Array<{ key: ReportFilterKey; label: string }>> {
    const accepted = new Set<ReportFilterKey>(definition.filters);
    const out: Array<{ key: ReportFilterKey; label: string }> = [];
    const named = async (key: ReportFilterKey, id: string | undefined, prefix: string, lookup: (id: string) => Promise<string | null>) => {
      if (!id || !accepted.has(key)) return;
      const label = await lookup(id);
      if (label) out.push({ key, label: `${prefix} : ${label}` });
    };

    await Promise.all([
      named("branchId", query.branchId, "Agence", async (id) => {
        const row = await prisma.branch.findFirst({ where: { id, tenantId }, select: { code: true, name: true } });
        return row ? `${row.code} — ${row.name}` : null;
      }),
      named("warehouseId", query.warehouseId, "Entrepôt", async (id) => {
        const row = await prisma.warehouse.findFirst({ where: { id, tenantId }, select: { code: true, name: true } });
        return row ? `${row.code} — ${row.name}` : null;
      }),
      named("customerId", query.customerId, "Client", async (id) => {
        const row = await prisma.customer.findFirst({ where: { id, tenantId }, select: { code: true, name: true } });
        return row ? `${row.code} — ${row.name}` : null;
      }),
      named("supplierId", query.supplierId, "Fournisseur", async (id) => {
        const row = await prisma.supplier.findFirst({ where: { id, tenantId }, select: { code: true, name: true } });
        return row ? `${row.code} — ${row.name}` : null;
      }),
      named("productId", query.productId, "Produit", async (id) => {
        const row = await prisma.product.findFirst({ where: { id, tenantId }, select: { code: true, name: true } });
        return row ? `${row.code} — ${row.name}` : null;
      }),
      named("categoryId", query.categoryId, "Catégorie", async (id) => {
        const row = await prisma.productCategory.findFirst({ where: { id, tenantId }, select: { name: true } });
        return row?.name ?? null;
      }),
      named("cashierId", query.cashierId, "Caissier", async (id) => {
        const row = await prisma.user.findFirst({ where: { id, tenantId }, select: { fullName: true } });
        return row?.fullName ?? null;
      }),
    ]);

    if (accepted.has("days")) out.push({ key: "days", label: `Sans mouvement depuis ${query.days} jours` });
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }
}
