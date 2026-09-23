import { zodResolver } from "@hookform/resolvers/zod";
import { createTaxRateSchema, createUnitSchema } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionCard, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatPercent } from "@/utils/format";
import { FormAlert, localName, nullable, type TaxRateRow, type UnitRow } from "./shared";

/** Unités et taux de taxe : la page `/catalogue/parametres`, réutilisée en onglet des catégories. */
export function CatalogueSettingsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("catalogue.settings.title")} subtitle={t("catalogue.settings.subtitle")} />
      <CatalogueSettingsPanel />
    </>
  );
}

export function CatalogueSettingsPanel() {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <UnitsSection />
      <TaxRatesSection />
    </div>
  );
}

// --- Unités ------------------------------------------------------------------

const unitForm = createUnitSchema.extend({ nameAr: z.string().trim().max(80).optional(), symbol: z.string().trim().max(12).optional() });
type UnitValues = z.infer<typeof unitForm>;

function UnitsSection() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [modal, setModal] = useState<UnitRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<UnitRow | null>(null);
  const units = useQuery({ queryKey: ["units"], queryFn: () => api<UnitRow[]>("/unites") });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["units"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/unites/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.units.deleted"));
      setDeleting(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const editable = can("settings.update");
  return (
    <SectionCard
      title={t("catalogue.units.title")}
      subtitle={t("catalogue.units.subtitle")}
      actions={
        editable ? (
          <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
            {t("catalogue.units.new")}
          </Button>
        ) : undefined
      }
    >
      {units.isLoading ? (
        <div className="p-4">
          <TableSkeleton rows={4} columns={3} />
        </div>
      ) : (units.data ?? []).length === 0 ? (
        <EmptyState title={t("catalogue.units.empty")} />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("catalogue.units.symbol")}</Th>
              <Th align="end">{t("catalogue.common.products")}</Th>
              {editable ? <Th align="end">{t("common.actions")}</Th> : null}
            </tr>
          </thead>
          <tbody>
            {(units.data ?? []).map((u) => (
              <Tr key={u.id}>
                <Td className="font-mono text-xs">{u.code}</Td>
                <Td className="text-ink-900 font-semibold">{localName(u, i18n.language)}</Td>
                <Td>{u.symbol ?? "—"}</Td>
                <Td align="end" className="tabular">
                  {u.productCount}
                </Td>
                {editable ? (
                  <Td align="end">
                    <span className="flex justify-end gap-1">
                      <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(u)} />
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={u.productCount > 0} onClick={() => setDeleting(u)} />
                    </span>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </tbody>
        </table>
      )}
      {modal ? (
        <UnitModal
          unit={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogue.units.delete")}
        message={t("catalogue.units.deleteConfirm", { name: deleting?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </SectionCard>
  );
}

function UnitModal({ unit, onClose, onSaved }: { unit: UnitRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<UnitValues>({
    resolver: zodResolver(unitForm),
    defaultValues: unit ? { code: unit.code, name: unit.name, nameAr: unit.nameAr ?? "", symbol: unit.symbol ?? "" } : { code: "", name: "", nameAr: "", symbol: "" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { code: values.code, name: values.name, nameAr: nullable(values.nameAr), symbol: nullable(values.symbol) };
      if (unit) await api(`/unites/${unit.id}`, { method: "PATCH", body });
      else await api("/unites", { method: "POST", body });
      toast.success(t("catalogue.units.saved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={unit ? t("catalogue.units.edit") : t("catalogue.units.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="unit-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="unit-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormAlert message={formError} className="sm:col-span-2" />
        <Input label={t("common.code")} required error={errors.code ? t("catalogue.common.invalidCode") : undefined} {...form.register("code")} />
        <Input label={t("catalogue.units.symbol")} {...form.register("symbol")} />
        <Input label={t("common.name")} required error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Input label={t("catalogue.common.nameAr")} dir="rtl" {...form.register("nameAr")} />
      </form>
    </Modal>
  );
}

// --- Taux de taxe ------------------------------------------------------------

const taxForm = createTaxRateSchema.extend({ isDefault: z.boolean(), status: z.enum(["ACTIVE", "INACTIVE"]) });
type TaxValues = z.infer<typeof taxForm>;

function TaxRatesSection() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [modal, setModal] = useState<TaxRateRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<TaxRateRow | null>(null);
  const rates = useQuery({ queryKey: ["taxRates"], queryFn: () => api<TaxRateRow[]>("/taxes") });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["taxRates"] });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/taxes/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.taxes.deleted"));
      setDeleting(null);
      void invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const editable = can("settings.update");
  return (
    <SectionCard
      title={t("catalogue.taxes.title")}
      subtitle={t("catalogue.taxes.subtitle")}
      actions={
        editable ? (
          <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
            {t("catalogue.taxes.new")}
          </Button>
        ) : undefined
      }
    >
      {rates.isLoading ? (
        <div className="p-4">
          <TableSkeleton rows={3} columns={3} />
        </div>
      ) : (rates.data ?? []).length === 0 ? (
        <EmptyState title={t("catalogue.taxes.empty")} />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th align="end">{t("catalogue.taxes.rate")}</Th>
              <Th>{t("common.status")}</Th>
              {editable ? <Th align="end">{t("common.actions")}</Th> : null}
            </tr>
          </thead>
          <tbody>
            {(rates.data ?? []).map((r) => (
              <Tr key={r.id}>
                <Td className="font-mono text-xs">{r.code}</Td>
                <Td>
                  <span className="text-ink-900 font-semibold">{r.name}</span>
                  {r.isDefault ? (
                    <Badge tone="info" className="ms-2">
                      {t("catalogue.taxes.default")}
                    </Badge>
                  ) : null}
                </Td>
                <Td align="end" className="tabular">
                  {formatPercent(r.ratePercent)}
                </Td>
                <Td>
                  <StatusBadge status={r.status} />
                </Td>
                {editable ? (
                  <Td align="end">
                    <span className="flex justify-end gap-1">
                      <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(r)} />
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={r.isDefault || r.productCount > 0} onClick={() => setDeleting(r)} />
                    </span>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </tbody>
        </table>
      )}
      {modal ? (
        <TaxModal
          rate={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void invalidate();
            void queryClient.invalidateQueries({ queryKey: ["products"] });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogue.taxes.delete")}
        message={t("catalogue.taxes.deleteConfirm", { name: deleting?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </SectionCard>
  );
}

function TaxModal({ rate, onClose, onSaved }: { rate: TaxRateRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<TaxValues>({
    resolver: zodResolver(taxForm),
    defaultValues: rate
      ? { code: rate.code, name: rate.name, ratePercent: rate.ratePercent, isDefault: rate.isDefault, status: rate.status as TaxValues["status"] }
      : { code: "", name: "", ratePercent: "0", isDefault: false, status: "ACTIVE" },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (rate) await api(`/taxes/${rate.id}`, { method: "PATCH", body: values });
      else await api("/taxes", { method: "POST", body: values });
      toast.success(t("catalogue.taxes.saved"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });
  const errors = form.formState.errors;
  return (
    <Modal
      open
      title={rate ? t("catalogue.taxes.edit") : t("catalogue.taxes.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="tax-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="tax-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormAlert message={formError} className="sm:col-span-2" />
        <Input label={t("common.code")} required error={errors.code ? t("catalogue.common.invalidCode") : undefined} {...form.register("code")} />
        <Input label={t("catalogue.taxes.rate")} required inputMode="decimal" hint={t("catalogue.taxes.rateHint")} error={errors.ratePercent ? t("catalogue.products.invalidNumber") : undefined} {...form.register("ratePercent")} />
        <Input label={t("common.name")} required wrapperClassName="sm:col-span-2" error={errors.name ? t("common.required") : undefined} {...form.register("name")} />
        <Select label={t("common.status")} {...form.register("status")}>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
        <div className="flex items-end">
          <Checkbox label={t("catalogue.taxes.isDefault")} description={t("catalogue.taxes.isDefaultHint")} {...form.register("isDefault")} />
        </div>
      </form>
    </Modal>
  );
}
