import { IMPORT_TYPES, type ImportType } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, Copy, Download, FileSpreadsheet, History, RotateCcw, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useToast } from "@/contexts/ToastContext";
import { apiDownload, apiList, apiUpload, api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";

/**
 * Importation de données (§45).
 *
 * L'écran raconte les trois temps du module : on prend le modèle, on dépose le
 * fichier et on **regarde** ce qui va se passer, puis seulement on confirme. Le
 * tableau de prévisualisation est le cœur de la page — il montre chaque ligne
 * avec son statut et ses erreurs par champ, parce qu'une importation muette est
 * exactement ce que le cahier des charges interdit.
 */

type RowStatus = "ok" | "error" | "duplicate" | "update";

interface PreviewRow {
  line: number;
  status: RowStatus;
  data: Record<string, string>;
  errors: Array<{ field: string; message: string }>;
}

interface Preview {
  token: string;
  type: ImportType;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  columns: string[];
  rows: PreviewRow[];
}

interface ImportResult {
  type: ImportType;
  created: number;
  updated: number;
  skipped: number;
  errors: Array<{ field: string; message: string }>;
}

interface HistoryRow {
  id: string;
  type: string;
  summary: string | null;
  actorLabel: string | null;
  createdAt: string;
  details: Record<string, unknown> | null;
}

const STATUS_TONE: Record<RowStatus, "success" | "danger" | "warning" | "info"> = {
  ok: "success",
  error: "danger",
  duplicate: "warning",
  update: "info",
};

export function ImportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);

  const [type, setType] = useState<ImportType>("products");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"create-only" | "upsert">("create-only");
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);

  const reset = () => {
    setPreview(null);
    setResult(null);
    setError(null);
    setFileName(null);
    setErrorsOnly(false);
    setSkipInvalid(false);
    if (fileInput.current) fileInput.current.value = "";
  };

  const history = useQuery({
    queryKey: ["data-import", "history", historyPage],
    queryFn: () => apiList<HistoryRow>("/importation/historique", { query: { page: historyPage, pageSize: 10 } }),
  });

  const analyse = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return apiUpload<Preview>(`/importation/${type}/analyser`, form);
    },
    onSuccess: (data) => {
      setPreview(data);
      setResult(null);
      setError(null);
      setSkipInvalid(false);
    },
    onError: (err) => {
      setPreview(null);
      setError(apiErrorMessage(err, t));
    },
  });

  const confirm = useMutation({
    mutationFn: () => api<ImportResult>(`/importation/${type}/confirmer`, { method: "POST", body: { token: preview!.token, mode, skipInvalid } }),
    onSuccess: (data) => {
      setResult(data);
      setPreview(null);
      setError(null);
      toast.success(t("dataImport.result.done", { created: data.created, updated: data.updated }));
      void queryClient.invalidateQueries({ queryKey: ["data-import"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      if (fileInput.current) fileInput.current.value = "";
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const accept = (file: File | null | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setError(null);
    analyse.mutate(file);
  };

  const downloadTemplate = async () => {
    try {
      await apiDownload(`/importation/modeles/${type}`, `modele-${type}.xlsx`);
    } catch (err) {
      toast.error(apiErrorMessage(err, t));
    }
  };

  const rows = preview ? (errorsOnly ? preview.rows.filter((row) => row.status === "error") : preview.rows) : [];
  const blocked = Boolean(preview && preview.invalid > 0 && !skipInvalid);
  const nothingToWrite = Boolean(preview && preview.valid === 0 && (mode === "create-only" || preview.duplicates === 0));

  return (
    <>
      <PageHeader
        title={t("dataImport.title")}
        subtitle={t("dataImport.subtitle")}
        actions={
          preview || result ? (
            <Button variant="secondary" icon={<RotateCcw className="size-4" aria-hidden />} onClick={reset}>
              {t("dataImport.restart")}
            </Button>
          ) : null
        }
      />

      <div className="flex flex-col gap-5">
        <SectionCard title={t("dataImport.step1.title")} subtitle={t("dataImport.step1.subtitle")} bodyClassName="p-5">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              label={t("dataImport.type")}
              value={type}
              onChange={(event) => {
                setType(event.target.value as ImportType);
                reset();
              }}
              wrapperClassName="w-full sm:w-72"
            >
              {IMPORT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`dataImport.types.${value}`)}
                </option>
              ))}
            </Select>
            <Button variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => void downloadTemplate()}>
              {t("dataImport.downloadTemplate")}
            </Button>
          </div>
          <p className="text-ink-500 mt-3 text-xs">{t(`dataImport.hints.${type}`)}</p>
        </SectionCard>

        <SectionCard title={t("dataImport.step2.title")} subtitle={t("dataImport.step2.subtitle")} bodyClassName="p-5">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              accept(event.dataTransfer.files?.[0]);
            }}
            className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${dragging ? "border-brand-400 bg-brand-50/60" : "border-ink-200"}`}
          >
            <span className="bg-brand-50 text-brand-500 grid size-14 place-items-center rounded-full">
              <FileSpreadsheet className="size-6" aria-hidden />
            </span>
            <p className="text-ink-800 font-semibold">{fileName ?? t("dataImport.dropHere")}</p>
            <p className="text-ink-500 text-xs">{t("dataImport.dropHint")}</p>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(event) => accept(event.target.files?.[0])}
            />
            <Button icon={<Upload className="size-4" aria-hidden />} loading={analyse.isPending} onClick={() => fileInput.current?.click()}>
              {t("dataImport.chooseFile")}
            </Button>
          </div>
        </SectionCard>

        {error ? <ErrorNotice message={error} /> : null}

        {preview ? (
          <SectionCard
            title={t("dataImport.step3.title")}
            subtitle={t("dataImport.step3.subtitle")}
            actions={
              <label className="text-ink-600 flex items-center gap-2 text-[13px] font-medium">
                <input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} className="border-ink-300 text-brand-600 size-4 rounded" />
                {t("dataImport.errorsOnly")}
              </label>
            }
            bodyClassName="p-5"
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              <StatCard label={t("dataImport.counters.total")} value={preview.total} />
              <StatCard label={t("dataImport.counters.valid")} value={preview.valid} tone="success" icon={<CheckCircle2 className="size-4" aria-hidden />} />
              <StatCard label={t("dataImport.counters.invalid")} value={preview.invalid} tone={preview.invalid > 0 ? "critical" : "default"} icon={<CircleAlert className="size-4" aria-hidden />} />
              <StatCard label={t("dataImport.counters.duplicates")} value={preview.duplicates} tone={preview.duplicates > 0 ? "warning" : "default"} icon={<Copy className="size-4" aria-hidden />} />
            </div>

            {rows.length === 0 ? (
              <EmptyState title={t("dataImport.preview.empty")} />
            ) : (
              <TableShell minWidth="52rem">
                <thead>
                  <tr>
                    <Th align="end">{t("dataImport.preview.line")}</Th>
                    <Th>{t("common.status")}</Th>
                    {preview.columns.map((column) => (
                      <Th key={column}>{column}</Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 500).map((row) => {
                    const errorByField = new Map(row.errors.map((e) => [e.field, e.message]));
                    return (
                      <Tr key={row.line} className={row.status === "error" ? "bg-bad-50/40" : ""}>
                        <Td align="end" className="tabular text-xs">
                          {row.line}
                        </Td>
                        <Td>
                          <Badge tone={STATUS_TONE[row.status]} dot>
                            {t(`dataImport.rowStatus.${row.status}`)}
                          </Badge>
                          {row.errors.length > 0 ? <p className="text-bad-700 mt-1 text-[11px]">{row.errors.map((e) => e.message).join(" · ")}</p> : null}
                        </Td>
                        {preview.columns.map((column, index) => {
                          const key = Object.keys(row.data)[index] ?? column;
                          const message = errorByField.get(key);
                          return (
                            <Td key={column} className={message ? "text-bad-700 font-semibold" : ""}>
                              <span className="block max-w-56 truncate">{row.data[key] || "—"}</span>
                              {message ? <span className="text-bad-700 block text-[11px] font-normal">{message}</span> : null}
                            </Td>
                          );
                        })}
                      </Tr>
                    );
                  })}
                </tbody>
              </TableShell>
            )}
            {rows.length > 500 ? <p className="text-ink-500 mt-2 text-xs">{t("dataImport.preview.truncated", { shown: 500, total: rows.length })}</p> : null}

            <div className="border-ink-100 mt-5 flex flex-col gap-4 border-t pt-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Select label={t("dataImport.mode.label")} value={mode} onChange={(event) => setMode(event.target.value as "create-only" | "upsert")} hint={t(`dataImport.mode.${mode}Hint`)}>
                  <option value="create-only">{t("dataImport.mode.createOnly")}</option>
                  <option value="upsert">{t("dataImport.mode.upsert")}</option>
                </Select>
                <div className="flex items-end">
                  <Checkbox
                    label={t("dataImport.skipInvalid")}
                    description={t("dataImport.skipInvalidHint")}
                    checked={skipInvalid}
                    disabled={preview.invalid === 0}
                    onChange={(event) => setSkipInvalid(event.target.checked)}
                  />
                </div>
              </div>
              {blocked ? <ErrorNotice message={t("dataImport.blocked", { count: preview.invalid })} /> : null}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="secondary" onClick={reset}>
                  {t("common.cancel")}
                </Button>
                <Button loading={confirm.isPending} disabled={blocked || nothingToWrite} onClick={() => confirm.mutate()}>
                  {t("dataImport.confirm")}
                </Button>
              </div>
            </div>
          </SectionCard>
        ) : null}

        {result ? (
          <SectionCard title={t("dataImport.result.title")} bodyClassName="p-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label={t("dataImport.result.created")} value={result.created} tone="success" />
              <StatCard label={t("dataImport.result.updated")} value={result.updated} tone="default" />
              <StatCard label={t("dataImport.result.skipped")} value={result.skipped} tone={result.skipped > 0 ? "warning" : "default"} />
            </div>
            {result.errors.length > 0 ? (
              <div className="mt-4">
                <h3 className="text-ink-700 mb-2 text-sm font-bold">{t("dataImport.result.rejected")}</h3>
                <ul className="text-bad-700 flex flex-col gap-1 text-xs">
                  {result.errors.slice(0, 100).map((item, index) => (
                    <li key={`${item.field}-${index}`}>
                      <span className="font-semibold">{t("dataImport.result.atLine", { line: item.field.split(".")[0] })}</span> · {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </SectionCard>
        ) : null}

        <SectionCard title={t("dataImport.history.title")} subtitle={t("dataImport.history.subtitle")}>
          {history.isLoading ? (
            <TableSkeleton rows={4} columns={4} />
          ) : (history.data?.data ?? []).length === 0 ? (
            <EmptyState icon={<History className="size-6" aria-hidden />} title={t("dataImport.history.empty")} description={t("dataImport.history.emptyHint")} />
          ) : (
            <>
              <TableShell minWidth="44rem">
                <thead>
                  <tr>
                    <Th>{t("dataImport.history.when")}</Th>
                    <Th>{t("dataImport.type")}</Th>
                    <Th>{t("dataImport.history.summary")}</Th>
                    <Th>{t("dataImport.history.who")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(history.data?.data ?? []).map((row) => (
                    <Tr key={row.id}>
                      <Td className="tabular text-xs whitespace-nowrap">{formatDateTime(row.createdAt)}</Td>
                      <Td>
                        <Badge tone="info">{t(`dataImport.types.${row.type}`, { defaultValue: row.type })}</Badge>
                      </Td>
                      <Td className="text-[13px]">{row.summary ?? "—"}</Td>
                      <Td className="text-xs">{row.actorLabel ?? "—"}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableShell>
              {history.data ? (
                <Pagination page={history.data.meta.page} pageSize={history.data.meta.pageSize} total={history.data.meta.total} totalPages={history.data.meta.totalPages} onPageChange={setHistoryPage} />
              ) : null}
            </>
          )}
        </SectionCard>
      </div>
    </>
  );
}
