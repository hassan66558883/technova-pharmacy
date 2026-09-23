import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { SectionCard, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime } from "@/utils/format";
import { formatRate } from "./shared";
import type { ExchangeRates } from "./types";

/** Taux de change (§44) : l'historique par devise, jamais modifié ; un nouveau taux s'ajoute avec sa date d'effet. */
export function ExchangeRatesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("");
  const [currency, setCurrency] = useState("");
  const [rate, setRate] = useState("");
  const [validFrom, setValidFrom] = useState(new Date().toISOString().slice(0, 10));
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);

  const rates = useQuery({ queryKey: ["settings", "exchange-rates", filter], queryFn: () => api<ExchangeRates>("/parametres/taux-de-change", { query: { currency: filter || undefined, limit: 200 } }) });
  const create = useMutation({
    mutationFn: (body: unknown) => api("/parametres/taux-de-change", { method: "POST", body }),
    onSuccess: () => { toast.success(t("procurement.rates.saved")); setRate(""); setSource(""); void queryClient.invalidateQueries({ queryKey: ["settings", "exchange-rates"] }); },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });
  const data = rates.data;
  const currencies = data?.currencies ?? [];

  return (
    <>
      <PageHeader title={t("procurement.rates.title")} subtitle={data ? t("procurement.rates.subtitle", { currency: data.baseCurrency }) : undefined} />
      {data ? (
        <div className="mb-5 grid gap-4 sm:grid-cols-3">
          {currencies.map((c) => (
            <StatCard key={c} label={t("procurement.rates.current", { currency: c })} value={data.current[c] ? `${formatRate(data.current[c]!)} ${data.baseCurrency}` : t("procurement.rates.none")} />
          ))}
        </div>
      ) : null}
      {can("settings.update") ? (
        <SectionCard title={t("procurement.rates.add")} subtitle={t("procurement.rates.addHint")} className="mb-5" bodyClassName="p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Select label={t("procurement.common.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)} required>
              <option value="">{t("procurement.rates.chooseCurrency")}</option>
              {currencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <Input type="number" inputMode="decimal" min="0" step="0.000001" label={t("procurement.rates.rate", { currency: data?.baseCurrency ?? "" })} value={rate} onChange={(e) => setRate(e.target.value)} required />
            <Input type="date" label={t("procurement.rates.validFrom")} value={validFrom} onChange={(e) => setValidFrom(e.target.value)} required />
            <Input label={t("procurement.rates.source")} value={source} onChange={(e) => setSource(e.target.value)} />
            <div className="flex items-end"><Button icon={<Plus className="size-4" aria-hidden />} loading={create.isPending} disabled={!currency || !rate || !validFrom} onClick={() => { setError(null); create.mutate({ currency, rate, validFrom, source: source.trim() || null }); }}>{t("procurement.rates.save")}</Button></div>
          </div>
          {error ? <div className="mt-3"><ErrorNotice message={error} /></div> : null}
        </SectionCard>
      ) : null}
      <Toolbar>
        <Select label={t("procurement.common.currency")} value={filter} onChange={(e) => setFilter(e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          {currencies.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </Select>
      </Toolbar>
      {rates.isLoading ? (
        <TableSkeleton columns={5} />
      ) : !data || data.rates.length === 0 ? (
        <div className="card"><EmptyState title={t("procurement.rates.empty")} description={t("procurement.rates.emptyHint")} /></div>
      ) : (
        <TableShell minWidth="40rem">
          <thead>
            <tr>
              <Th>{t("procurement.common.currency")}</Th>
              <Th align="end">{t("procurement.common.rate")}</Th>
              <Th>{t("procurement.rates.validFrom")}</Th>
              <Th>{t("procurement.rates.source")}</Th>
              <Th>{t("procurement.rates.recordedBy")}</Th>
            </tr>
          </thead>
          <tbody>
            {data.rates.map((r) => (
              <Tr key={r.id}>
                <Td className="font-semibold">{r.currency}</Td>
                <Td align="end" className="tabular">{formatRate(r.rate)} {data.baseCurrency}</Td>
                <Td>{formatDate(r.validFrom)}</Td>
                <Td className="text-xs">{r.source ?? "—"}</Td>
                <Td className="text-xs">{r.createdByName ?? "—"} · {formatDateTime(r.createdAt)}</Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </>
  );
}
