import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, ShieldX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useListQuery } from "@/hooks/useListQuery";
import { apiList } from "@/services/api";
import { formatDate, formatNumber } from "@/utils/format";
import { SearchBox } from "@/pages/stock/shared";
import { ExpiryBadge } from "./shared";
import type { ComplianceRow } from "./types";

/**
 * Statut de conformité (§26) : pour chaque produit actif, son enregistrement,
 * le certificat de son fabricant et la licence de ses fournisseurs. Un produit
 * non conforme dit pourquoi ; c'est la liste de travail de la conformité.
 */
export function CompliancePage() {
  const { t } = useTranslation();
  const list = useListQuery();

  const compliance = useQuery({
    queryKey: ["regulatory", "compliance", list.page, list.pageSize, list.q, list.filters],
    queryFn: () =>
      apiList<ComplianceRow>("/reglementation/conformite", {
        query: { page: list.page, pageSize: list.pageSize, q: list.q, nonCompliantOnly: list.filters.nonCompliantOnly === "1" ? true : undefined },
      }),
  });
  const rows = compliance.data?.data ?? [];
  const totals = rows[0];

  return (
    <>
      <PageHeader title={t("regulatory.compliance.title")} subtitle={t("regulatory.compliance.subtitle")} />

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <StatCard label={t("regulatory.compliance.compliant")} value={formatNumber(totals?.compliantCount ?? 0)} icon={<ShieldCheck className="size-4" aria-hidden />} tone="success" />
        <StatCard label={t("regulatory.compliance.nonCompliant")} value={formatNumber(totals?.nonCompliantCount ?? 0)} icon={<ShieldX className="size-4" aria-hidden />} tone="critical" />
      </div>

      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("regulatory.compliance.searchPlaceholder")} />
        <div className="pb-2">
          <Checkbox
            label={t("regulatory.compliance.nonCompliantOnly")}
            checked={list.filters.nonCompliantOnly === "1"}
            onChange={(e) => list.setFilter("nonCompliantOnly", e.target.checked ? "1" : null)}
          />
        </div>
      </Toolbar>

      {compliance.isLoading ? (
        <TableSkeleton columns={5} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("regulatory.compliance.empty")} description={t("regulatory.compliance.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="68rem">
          <thead>
            <tr>
              <Th>{t("regulatory.common.product")}</Th>
              <Th>{t("regulatory.compliance.registration")}</Th>
              <Th>{t("regulatory.compliance.manufacturer")}</Th>
              <Th>{t("regulatory.compliance.suppliers")}</Th>
              <Th>{t("regulatory.compliance.reasons")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.productId}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.productName}</p>
                  <p className="text-ink-500 text-xs">{row.productCode}</p>
                  <span className="mt-1 inline-block">
                    <Badge tone={row.compliant ? "success" : "danger"} dot>
                      {row.compliant ? t("regulatory.compliance.compliant") : t("regulatory.compliance.nonCompliant")}
                    </Badge>
                  </span>
                </Td>
                <Td>
                  {row.registrationStatus ? (
                    <>
                      <StatusBadge status={row.registrationStatus} />
                      <p className="text-ink-500 mt-1 text-xs">{row.registrationNumber ?? "—"}</p>
                      <p className="tabular text-xs">
                        {formatDate(row.registrationExpiresAt)}{" "}
                        <ExpiryBadge days={row.registrationExpiresAt ? Math.round((new Date(row.registrationExpiresAt).getTime() - Date.now()) / 86_400_000) : null} />
                      </p>
                    </>
                  ) : (
                    <span className="text-ink-500">{t("regulatory.common.none")}</span>
                  )}
                </Td>
                <Td>
                  {row.manufacturer ? (
                    <>
                      <p>{row.manufacturer.name}</p>
                      <Badge tone={row.manufacturerCertified ? "success" : "danger"}>
                        {row.manufacturerCertified ? t("regulatory.compliance.compliant") : t("regulatory.compliance.nonCompliant")}
                      </Badge>
                    </>
                  ) : (
                    <span className="text-ink-500">{t("regulatory.common.none")}</span>
                  )}
                </Td>
                <Td className="text-xs">
                  {row.suppliers.length === 0 ? (
                    <span className="text-ink-500">{t("regulatory.common.none")}</span>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {row.suppliers.map((supplier) => (
                        <li key={supplier.id} className="flex items-center gap-1.5">
                          <Badge tone={supplier.licensed ? "success" : "danger"} dot>
                            {supplier.name}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </Td>
                <Td className="text-xs">
                  {row.reasons.length === 0 ? (
                    "—"
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {row.reasons.map((reason) => (
                        <li key={reason} className="text-bad-700">
                          {t(`regulatory.compliance.reasonCodes.${reason}`)}
                        </li>
                      ))}
                    </ul>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {compliance.data ? <Pagination {...compliance.data.meta} onPageChange={list.setPage} /> : null}
    </>
  );
}
