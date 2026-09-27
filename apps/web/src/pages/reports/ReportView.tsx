import { useQuery } from "@tanstack/react-query";
import { FileDown, FileSpreadsheet, FileText, Printer, TableProperties } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BarChart, DonutChart, LineChart, SERIES_COLOURS } from "@/components/charts/Charts";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ChartCard, SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiDownload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { currencyLabel, formatDate, formatDateTime, formatMoney, formatNumber, formatPercent, formatQuantity } from "@/utils/format";
import { queryFor, reportFileName, type ReportDefinition, type ReportFilters, type ReportPayload } from "./shared";

/**
 * Le rendu d'un rapport, quel qu'il soit (§33, §34).
 *
 * Les vingt-sept rapports passent par ici : l'API décrit ses colonnes et leur
 * type, ce composant sait les afficher, les totaliser, les tracer et les
 * imprimer. Aucun rapport n'a d'écran à lui.
 */

type Cell = string | number | null;
type ReportColumn = ReportPayload["columns"][number];

function alignOf(type: ReportColumn["type"]): "start" | "end" {
  return type === "text" || type === "status" || type === "date" ? "start" : "end";
}

export function ReportView({ definition, filters }: { definition: ReportDefinition | undefined; filters: ReportFilters }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const slug = definition?.slug ?? "";
  const params = queryFor(definition, filters);

  const report = useQuery({
    queryKey: ["reports", slug, params],
    queryFn: () => api<ReportPayload>(`/rapports/${slug}`, { query: params }),
    enabled: Boolean(slug),
  });

  const currency = report.data?.currency ?? user?.tenantCurrency ?? "XAF";

  /** Un libellé de colonne : la clé traduite, à défaut l'en-tête français que porte le fichier. */
  const header = (column: ReportColumn) => t(`reports.columns.${column.key}`, { defaultValue: column.label });

  function cell(column: ReportColumn, value: Cell) {
    if (value === null || value === undefined || value === "") return "—";
    switch (column.type) {
      case "money":
        return formatMoney(value, currency);
      case "quantity":
        return formatQuantity(value);
      case "number":
        return formatNumber(value);
      case "percent":
        return formatPercent(value);
      case "date":
        return String(value).includes("T") ? formatDateTime(String(value)) : formatDate(String(value));
      case "status":
        return String(value);
      default:
        return String(value);
    }
  }

  const download = async (format: "csv" | "xlsx" | "pdf") => {
    try {
      await apiDownload(`/rapports/${slug}`, reportFileName(slug, filters, format), { ...params, format });
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    }
  };

  if (report.isLoading) return <TableSkeleton columns={6} rows={8} />;
  if (report.error || !report.data) return <ErrorNotice message={apiErrorMessage(report.error, t)} />;

  const data = report.data;
  const title = t(`reports.list.${data.titleKey}.title`, { defaultValue: data.title });
  const chartNode = renderChart(data, currency, t);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="min-w-0">
          <p className="text-ink-500 text-sm">
            {t("reports.table.rows", { count: data.rowCount })} · {t("reports.table.generatedAt", { date: formatDateTime(data.generatedAt) })}
          </p>
          {data.appliedFilters.length > 0 ? (
            <ul className="text-ink-600 mt-1.5 flex flex-wrap gap-1.5 text-xs" aria-label={t("reports.filters.applied")}>
              {data.appliedFilters.map((filter) => (
                <li key={filter.key} className="bg-brand-50 text-brand-700 rounded-full px-2 py-0.5 font-medium">
                  {filter.label}
                </li>
              ))}
            </ul>
          ) : null}
          {data.rowCount >= 1000 ? <p className="text-warn-700 mt-1.5 text-xs">{t("reports.table.truncated", { count: data.rowCount })}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<FileText className="size-4" aria-hidden />} onClick={() => void download("csv")}>
            {t("reports.actions.exportCsv")}
          </Button>
          <Button variant="secondary" size="sm" icon={<FileSpreadsheet className="size-4" aria-hidden />} onClick={() => void download("xlsx")}>
            {t("reports.actions.exportExcel")}
          </Button>
          <Button variant="secondary" size="sm" icon={<FileDown className="size-4" aria-hidden />} onClick={() => void download("pdf")}>
            {t("common.exportPdf")}
          </Button>
          <Button size="sm" icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
            {t("reports.actions.print")}
          </Button>
        </div>
      </div>

      {chartNode ? (
        <div className="print:hidden">
          <ChartCard title={title} subtitle={t(`reports.list.${data.titleKey}.description`, { defaultValue: "" })}>
            {chartNode}
          </ChartCard>
        </div>
      ) : null}

      <div className="print:hidden">
        {data.rows.length === 0 ? (
          <SectionCard title={title}>
            <EmptyState icon={<TableProperties className="size-6" aria-hidden />} title={t("reports.table.empty")} description={t("reports.table.emptyHint")} />
          </SectionCard>
        ) : (
          <TableShell minWidth={`${Math.max(40, data.columns.length * 9)}rem`}>
            <thead>
              <tr>
                {data.columns.map((column) => (
                  <Th key={column.key} align={alignOf(column.type)}>
                    {header(column)}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => (
                <Tr key={index}>
                  {data.columns.map((column) => (
                    <Td key={column.key} align={alignOf(column.type)} className={column.type === "text" || column.type === "status" ? "" : "tabular"}>
                      {column.type === "status" && row[column.key] ? (
                        <StatusBadge status={String(row[column.key])} label={t(`reports.cells.${String(row[column.key])}`, { defaultValue: "" }) || undefined} />
                      ) : (
                        cell(column, row[column.key] ?? null)
                      )}
                    </Td>
                  ))}
                </Tr>
              ))}
            </tbody>
            {data.totals ? (
              <tfoot>
                <tr className="bg-ink-50 font-bold">
                  {data.columns.map((column, index) => (
                    <Td key={column.key} align={alignOf(column.type)} className={`text-ink-900 ${column.type === "text" || column.type === "status" ? "" : "tabular"}`}>
                      {index === 0 ? t("reports.table.total") : column.total ? cell(column, data.totals?.[column.key] ?? null) : ""}
                    </Td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </TableShell>
        )}
      </div>

      <ReportPaper data={data} title={title} currency={currency} header={header} cell={cell} dir={i18n.dir()} company={{ name: user?.tenantName ?? "", logoUrl: user?.tenantLogoUrl ?? null }} />
    </div>
  );
}

/** La feuille imprimable : l'en-tête société, le titre, la période, les filtres et le tableau. */
function ReportPaper({
  data,
  title,
  currency,
  header,
  cell,
  dir,
  company,
}: {
  data: ReportPayload;
  title: string;
  currency: string;
  header: (column: ReportColumn) => string;
  cell: (column: ReportColumn, value: Cell) => string;
  dir: string;
  company: { name: string; logoUrl: string | null };
}) {
  const { t } = useTranslation();
  return (
    <article className="paper hidden bg-white p-6 text-[11px] text-black print:block" dir={dir}>
      <header className="border-ink-200 mb-3 flex items-start justify-between gap-6 border-b pb-3">
        <div className="flex items-start gap-3">
          {company.logoUrl ? <img src={company.logoUrl} alt="" className="h-12 w-auto object-contain" /> : null}
          <div>
            <h1 className="text-base font-bold">{company.name}</h1>
            <p className="text-ink-600">
              {t("reports.print.currency")} : {currencyLabel(currency)}
            </p>
          </div>
        </div>
        <div className="text-end">
          <p className="text-brand-700 text-lg font-extrabold">{title}</p>
          <p className="text-ink-600">
            {t("reports.print.period")} : {formatDate(data.period.from)} — {formatDate(data.period.to)}
          </p>
          <p className="text-ink-600">{t("reports.print.printedAt", { date: formatDateTime(data.generatedAt) })}</p>
        </div>
      </header>

      {data.appliedFilters.length > 0 ? (
        <p className="text-ink-600 mb-2">
          {t("reports.print.filters")} : {data.appliedFilters.map((filter) => filter.label).join(" · ")}
        </p>
      ) : null}

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-ink-50 text-[10px] tracking-wide uppercase">
            {data.columns.map((column) => (
              <th key={column.key} className={`border-ink-200 border px-1.5 py-1 ${alignOf(column.type) === "end" ? "text-end" : "text-start"}`}>
                {header(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, index) => (
            <tr key={index}>
              {data.columns.map((column) => (
                <td key={column.key} className={`border-ink-200 border px-1.5 py-1 ${alignOf(column.type) === "end" ? "tabular text-end" : "text-start"}`}>
                  {column.type === "status" && row[column.key]
                    ? t(`reports.cells.${String(row[column.key])}`, { defaultValue: t(`status.${String(row[column.key])}`, { defaultValue: String(row[column.key]) }) })
                    : cell(column, row[column.key] ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {data.totals ? (
          <tfoot>
            <tr className="bg-ink-50 font-bold">
              {data.columns.map((column, index) => (
                <td key={column.key} className={`border-ink-200 border px-1.5 py-1 ${alignOf(column.type) === "end" ? "tabular text-end" : "text-start"}`}>
                  {index === 0 ? t("reports.table.total") : column.total ? cell(column, data.totals?.[column.key] ?? null) : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </article>
  );
}

/** Le graphique qui va au rapport : courbe pour une série temporelle, barres pour un classement, anneau pour une répartition. */
function renderChart(data: ReportPayload, currency: string, t: (key: string, options?: Record<string, unknown>) => string) {
  const chart = data.chart;
  if (!chart || chart.kind === "none" || data.rows.length === 0) return null;
  const valueColumn = data.columns.find((column) => column.key === chart.valueKey);
  const asMoney = valueColumn?.type === "money";
  const format = (value: number) => (asMoney ? formatMoney(value, currency) : formatNumber(value));
  const labelOf = (row: ReportPayload["rows"][number]) => String(row[chart.labelKey] ?? "—");
  const valueOf = (row: ReportPayload["rows"][number]) => Number(row[chart.valueKey] ?? 0);

  if (chart.kind === "line") {
    return <LineChart series={[{ label: t(`reports.columns.${chart.valueKey}`, { defaultValue: chart.valueKey }), colour: SERIES_COLOURS[0]!, points: data.rows.map(valueOf) }]} labels={data.rows.map(labelOf)} emptyMessage={t("reports.chart.empty")} formatValue={format} />;
  }

  // Un classement peut porter deux fois la même étiquette (une catégorie présente dans deux entrepôts) :
  // on additionne avant de trier, sinon l'anneau montrerait deux parts pour une seule famille.
  const merged = new Map<string, number>();
  for (const row of data.rows) merged.set(labelOf(row), (merged.get(labelOf(row)) ?? 0) + valueOf(row));
  const ranked = [...merged.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, chart.limit ?? 10);
  if (chart.kind === "donut") {
    return <DonutChart slices={ranked} emptyMessage={t("reports.chart.empty")} formatValue={format} />;
  }
  return (
    <BarChart
      horizontal
      series={[{ label: t(`reports.columns.${chart.valueKey}`, { defaultValue: chart.valueKey }), colour: SERIES_COLOURS[0]!, points: ranked.map((row) => row.value) }]}
      labels={ranked.map((row) => row.label)}
      emptyMessage={t("reports.chart.empty")}
      formatValue={format}
    />
  );
}
