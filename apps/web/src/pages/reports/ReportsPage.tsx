import { BarChart3, Boxes, ChevronRight, Landmark, ShoppingCart } from "lucide-react";
import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/PageHeader";
import { REPORT_GROUP_PATHS, useReportCatalogue, type ReportGroup } from "./shared";

/** L'icône de chaque groupe : quatre familles, quatre repères visuels. */
const ICONS: Record<ReportGroup, ComponentType<{ className?: string }>> = {
  ventes: BarChart3,
  stocks: Boxes,
  finance: Landmark,
  achats: ShoppingCart,
};

/** L'accueil des rapports (§33) : les quatre groupes, ce qu'ils contiennent, et un lien vers chacun. */
export function ReportsPage() {
  const { t } = useTranslation();
  const catalogue = useReportCatalogue();

  return (
    <>
      <PageHeader title={t("reports.title")} subtitle={t("reports.subtitle")} />
      <div className="grid gap-4 sm:grid-cols-2">
        {(catalogue.data?.groups ?? []).map((group) => {
          const Icon = ICONS[group.group];
          return (
            <Link key={group.group} to={REPORT_GROUP_PATHS[group.group]} className="card card-interactive flex flex-col p-5">
              <div className="flex items-start gap-3">
                <span className="bg-brand-50 text-brand-500 grid size-10 shrink-0 place-items-center rounded-lg">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-ink-900 text-[15px] font-bold">{t(`reports.groups.${group.group}.title`)}</h2>
                  <p className="text-ink-500 mt-0.5 text-xs">{t(`reports.groups.${group.group}.description`)}</p>
                </div>
                <ChevronRight className="text-ink-300 size-4 shrink-0 rtl:rotate-180" aria-hidden />
              </div>
              <ul className="text-ink-600 mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {group.reports.map((report) => (
                  <li key={report.slug} className="bg-ink-100/70 rounded-full px-2 py-0.5">
                    {t(`reports.list.${report.titleKey}.title`)}
                  </li>
                ))}
              </ul>
              <p className="text-ink-400 mt-3 text-[11px] font-semibold tracking-wider uppercase">{t("reports.reportCount", { count: group.reports.length })}</p>
            </Link>
          );
        })}
      </div>
    </>
  );
}
