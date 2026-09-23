import { PAYMENT_METHOD_KINDS } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader, TabPanel } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { useBankAccounts, useCashAccounts } from "./shared";
import type { PaymentMethodRow } from "./types";

/**
 * Modes de paiement (§24). L'architecture est configurable : le fournisseur
 * d'un Mobile Money et ses paramètres sont des données, pas du code.
 */
export function PaymentMethodsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [editing, setEditing] = useState<PaymentMethodRow | null>(null);
  const [creating, setCreating] = useState(false);

  const methods = useQuery({ queryKey: ["finance", "methods", "page"], queryFn: () => apiList<PaymentMethodRow>("/finance/modes-paiement", { query: { pageSize: 100 } }) });
  const rows = methods.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("finance.methods.title")}
        subtitle={t("finance.methods.subtitle")}
        actions={can("settings.update") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>{t("finance.methods.new")}</Button> : null}
      />
      <TabPanel>
        {methods.isLoading ? (
          <TableSkeleton columns={5} />
        ) : rows.length === 0 ? (
          <EmptyState title={t("finance.methods.empty")} description={t("finance.methods.emptyHint")} />
        ) : (
          <TableShell minWidth="56rem">
            <thead>
              <tr>
                <Th>{t("common.code")}</Th>
                <Th>{t("common.name")}</Th>
                <Th>{t("finance.methods.kind")}</Th>
                <Th>{t("finance.methods.provider")}</Th>
                <Th>{t("finance.common.account")}</Th>
                <Th>{t("finance.methods.reference")}</Th>
                <Th>{t("common.status")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Tr key={row.id} onClick={can("settings.update") ? () => setEditing(row) : undefined}>
                  <Td className="text-ink-900 font-semibold">{row.code}</Td>
                  <Td>{row.name}</Td>
                  <Td><Badge tone="info">{t(`finance.methodKinds.${row.kind}`)}</Badge></Td>
                  <Td className="text-xs">{row.providerName?.trim() ? row.providerName : <span className="text-warn-700">{t("finance.methods.providerMissing")}</span>}</Td>
                  <Td className="text-xs">{row.cashAccount?.name ?? row.bankAccount?.name ?? "—"}</Td>
                  <Td className="text-xs">{row.requiresReference ? t("common.confirm") : "—"}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </TabPanel>
      {creating ? <MethodForm onClose={() => setCreating(false)} /> : null}
      {editing ? <MethodForm method={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function MethodForm({ method, onClose }: { method?: PaymentMethodRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const cash = useCashAccounts();
  const banks = useBankAccounts();
  const [code, setCode] = useState(method?.code ?? "");
  const [name, setName] = useState(method?.name ?? "");
  const [nameAr, setNameAr] = useState(method?.nameAr ?? "");
  const [kind, setKind] = useState(method?.kind ?? "CASH");
  const [providerName, setProviderName] = useState(method?.providerName ?? "");
  const [providerConfig, setProviderConfig] = useState(method?.providerConfig ? JSON.stringify(method.providerConfig, null, 2) : "");
  const [requiresReference, setRequiresReference] = useState(method?.requiresReference ?? false);
  const [feePercent, setFeePercent] = useState(method?.feePercent ?? "0");
  const [account, setAccount] = useState(method?.cashAccountId ? `CASH:${method.cashAccountId}` : method?.bankAccountId ? `BANK:${method.bankAccountId}` : "");
  const [status, setStatus] = useState(method?.status ?? "ACTIVE");
  const [error, setError] = useState<string | null>(null);

  const parsedConfig = (): Record<string, unknown> | null | undefined => {
    if (!providerConfig.trim()) return null;
    try {
      return JSON.parse(providerConfig) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const configInvalid = parsedConfig() === undefined;

  const save = useMutation({
    mutationFn: () => {
      const [accountKind, accountId] = account.split(":");
      const body = {
        code: code.trim(),
        name: name.trim(),
        nameAr: nameAr.trim() || null,
        kind,
        providerName: providerName.trim() || null,
        providerConfig: parsedConfig() ?? null,
        requiresReference,
        feePercent: Number(feePercent || 0).toFixed(2),
        cashAccountId: accountKind === "CASH" ? accountId : null,
        bankAccountId: accountKind === "BANK" ? accountId : null,
        status,
      };
      return method ? api<PaymentMethodRow>(`/finance/modes-paiement/${method.id}`, { method: "PATCH", body }) : api<PaymentMethodRow>("/finance/modes-paiement", { method: "POST", body });
    },
    onSuccess: () => {
      toast.success(method ? t("finance.methods.saved") : t("finance.methods.created"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={method ? t("finance.methods.edit") : t("finance.methods.new")}
      description={t("finance.methods.formHint")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={!code.trim() || name.trim().length < 2 || configInvalid} onClick={() => { setError(null); save.mutate(); }}>
            {method ? t("common.save") : t("common.create")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required disabled={Boolean(method)} />
        <Select label={t("finance.methods.kind")} value={kind} onChange={(e) => setKind(e.target.value)}>
          {PAYMENT_METHOD_KINDS.map((option) => (
            <option key={option} value={option}>{t(`finance.methodKinds.${option}`)}</option>
          ))}
        </Select>
        <Input label={t("common.name")} value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label={t("finance.methods.nameAr")} value={nameAr} onChange={(e) => setNameAr(e.target.value)} dir="rtl" />
        <Input label={t("finance.methods.provider")} value={providerName} onChange={(e) => setProviderName(e.target.value)} hint={t("finance.methods.providerHint")} />
        <Input type="number" inputMode="decimal" min="0" max="100" step="0.01" label={t("finance.methods.feePercent")} value={feePercent} onChange={(e) => setFeePercent(e.target.value)} />
        <Select label={t("finance.common.account")} value={account} onChange={(e) => setAccount(e.target.value)} wrapperClassName="sm:col-span-2">
          <option value="">{t("finance.methods.noAccount")}</option>
          <optgroup label={t("nav.cash")}>
            {(cash.data?.data ?? []).map((row) => (
              <option key={row.id} value={`CASH:${row.id}`}>{row.code} — {row.name}</option>
            ))}
          </optgroup>
          <optgroup label={t("nav.bank")}>
            {(banks.data?.data ?? []).map((row) => (
              <option key={row.id} value={`BANK:${row.id}`}>{row.code} — {row.bankName}</option>
            ))}
          </optgroup>
        </Select>
        <Textarea
          label={t("finance.methods.providerConfig")}
          value={providerConfig}
          onChange={(e) => setProviderConfig(e.target.value)}
          rows={4}
          wrapperClassName="sm:col-span-2"
          hint={t("finance.methods.providerConfigHint")}
          error={configInvalid ? t("finance.methods.providerConfigInvalid") : undefined}
        />
        <Checkbox label={t("finance.methods.requiresReference")} description={t("finance.methods.requiresReferenceHint")} checked={requiresReference} onChange={(e) => setRequiresReference(e.target.checked)} />
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}
