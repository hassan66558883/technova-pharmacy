import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CustomerOption } from "@/components/pickers/CustomerPicker";
import type { ProductOption } from "@/components/pickers/ProductPicker";
import { PageHeader, PageTabs } from "@/components/ui/PageHeader";
import { useListQuery } from "@/hooks/useListQuery";
import { ReportFilters } from "./ReportFilters";
import { ReportView } from "./ReportView";
import { periodShortcut, useReportCatalogue, type ReportFilters as Filters, type ReportGroup } from "./shared";

/**
 * Une page par groupe de rapports (§33) : les onglets choisissent le rapport,
 * la barre de filtres s'adapte à ce qu'il accepte, `ReportView` fait le reste.
 *
 * L'état vit dans l'URL — rapport choisi, période, dimensions — pour qu'un
 * rapport se partage par un lien. Les deux sélecteurs de recherche (client,
 * produit) gardent en plus l'objet choisi, le temps de la visite.
 */
export function ReportGroupPage({ group, only }: { group: ReportGroup; only?: string }) {
  const { t } = useTranslation();
  const catalogue = useReportCatalogue();
  const list = useListQuery();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [product, setProduct] = useState<ProductOption | null>(null);

  const reports = useMemo(() => {
    const all = catalogue.data?.reports ?? [];
    return only ? all.filter((report) => report.slug === only) : all.filter((report) => report.group === group);
  }, [catalogue.data, group, only]);

  const selected = reports.find((report) => report.slug === list.filters.r) ?? reports[0];
  const defaultPeriod = periodShortcut("month");
  const filters: Filters = {
    from: list.filters.from || defaultPeriod.from,
    to: list.filters.to || defaultPeriod.to,
    warehouseId: list.filters.warehouseId,
    customerId: list.filters.customerId,
    supplierId: list.filters.supplierId,
    productId: list.filters.productId,
    categoryId: list.filters.categoryId,
    branchId: list.filters.branchId,
    cashierId: list.filters.cashierId,
    groupBy: list.filters.groupBy || "day",
    days: list.filters.days || "180",
  };

  const reset = () => {
    setCustomer(null);
    setProduct(null);
    list.update({ ...periodShortcut("month"), warehouseId: null, customerId: null, supplierId: null, productId: null, categoryId: null, branchId: null, cashierId: null, groupBy: null, days: null });
  };

  const title = selected ? t(`reports.list.${selected.titleKey}.title`) : t(`reports.groups.${group}.title`);

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={t(`reports.groups.${group}.title`)} subtitle={selected ? t(`reports.list.${selected.titleKey}.description`) : t(`reports.groups.${group}.description`)} trail={only ? title : undefined} />
      </div>

      {reports.length > 1 ? (
        <div className="mb-4 print:hidden">
          <PageTabs
            label={t("reports.chooseReport")}
            value={selected?.slug ?? ""}
            options={reports.map((report) => ({ value: report.slug, label: t(`reports.list.${report.titleKey}.title`) }))}
            onChange={(slug) => list.update({ r: slug })}
          />
        </div>
      ) : null}

      <ReportFilters
        definition={selected}
        filters={filters}
        onChange={(patch) => list.update(patch)}
        onReset={reset}
        customer={customer}
        onCustomerChange={setCustomer}
        product={product}
        onProductChange={setProduct}
      />

      <ReportView definition={selected} filters={filters} />
    </>
  );
}
