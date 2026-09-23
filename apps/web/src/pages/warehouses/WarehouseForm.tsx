import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { FormSection } from "@/components/ui/Cards";
import { Checkbox, Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { ApiError, api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import type { ManagerCandidate, WarehouseRow } from "./types";

/**
 * Le formulaire d'un entrepôt, partagé par la création (modal) et l'onglet
 * Paramètres. La validation stricte reste côté serveur ; ici on vérifie ce
 * qu'un utilisateur peut corriger avant d'envoyer.
 */

const warehouseFormSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._\-/]+$/),
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).optional(),
  address: z.string().trim().max(400).optional(),
  city: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(24).optional(),
  branchId: z.string().optional(),
  managerId: z.string().optional(),
  isMain: z.boolean().optional(),
  allowNegativeStock: z.boolean().optional(),
});
export type WarehouseFormValues = z.infer<typeof warehouseFormSchema>;

interface Branch {
  id: string;
  name: string;
  status: string;
}

/** Chaînes vides → `null` en modification (on efface), absentes en création. */
export function toWarehousePayload(values: WarehouseFormValues, mode: "create" | "update"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "boolean") out[key] = value;
    else if (value === undefined || value === "") {
      if (mode === "update" && ["nameAr", "address", "city", "phone", "branchId", "managerId"].includes(key)) out[key] = null;
    } else out[key] = value;
  }
  return out;
}

export function warehouseToValues(warehouse: WarehouseRow): WarehouseFormValues {
  return {
    code: warehouse.code,
    name: warehouse.name,
    nameAr: warehouse.nameAr ?? "",
    address: warehouse.address ?? "",
    city: warehouse.city ?? "",
    phone: warehouse.phone ?? "",
    branchId: warehouse.branchId ?? "",
    managerId: warehouse.managerId ?? "",
    isMain: warehouse.isMain,
    allowNegativeStock: warehouse.allowNegativeStock,
  };
}

export function useWarehouseForm(defaults: WarehouseFormValues) {
  return useForm<WarehouseFormValues>({ resolver: zodResolver(warehouseFormSchema), defaultValues: defaults });
}

interface FieldsProps {
  form: ReturnType<typeof useWarehouseForm>;
  serverErrors: Record<string, string>;
  readOnly?: boolean;
  /** L'entrepôt courant, pour nommer une agence ou un responsable qu'on ne peut pas lister. */
  current?: WarehouseRow | null;
  /** Le drapeau de stock négatif se règle dans l'onglet Paramètres, pas à la création. */
  showRules?: boolean;
}

export function WarehouseFormFields({ form, serverErrors, readOnly = false, current = null, showRules = true }: FieldsProps) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const fieldError = (name: string, fallback: string) => (serverErrors[name] ? serverErrors[name] : errors[name] ? fallback : undefined);

  const branches = useQuery({ queryKey: ["branches"], queryFn: () => api<Branch[]>("/branches"), enabled: can("company.view") });
  const managers = useQuery({ queryKey: ["warehouse-managers"], queryFn: () => api<ManagerCandidate[]>("/entrepots/responsables"), enabled: can("warehouses.update") });

  const canSetNegative = can("settings.update");
  const negative = form.watch("allowNegativeStock");

  return (
    <div className="flex flex-col gap-5">
      <FormSection title={t("warehouses.settings.identity")}>
        <Input label={t("common.code")} required disabled={readOnly} error={fieldError("code", t("common.required"))} {...form.register("code")} />
        <Input label={t("common.name")} required disabled={readOnly} error={fieldError("name", t("common.required"))} {...form.register("name")} />
        <Input label={t("warehouses.nameAr")} dir="rtl" disabled={readOnly} error={serverErrors.nameAr} wrapperClassName="sm:col-span-2" {...form.register("nameAr")} />
      </FormSection>
      <FormSection title={t("warehouses.settings.contact")}>
        <Input label={t("common.address")} disabled={readOnly} error={serverErrors.address} wrapperClassName="sm:col-span-2" {...form.register("address")} />
        <Input label={t("common.city")} disabled={readOnly} error={serverErrors.city} {...form.register("city")} />
        <Input label={t("common.phone")} disabled={readOnly} error={fieldError("phone", t("common.invalidPhone"))} {...form.register("phone")} />
      </FormSection>
      <FormSection title={t("warehouses.settings.organisation")}>
        {branches.data ? (
          <Select label={t("warehouses.branch")} disabled={readOnly} error={serverErrors.branchId} {...form.register("branchId")}>
            <option value="">{t("warehouses.noBranch")}</option>
            {branches.data.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        ) : (
          <Input label={t("warehouses.branch")} disabled value={current?.branch?.name ?? t("warehouses.noBranch")} readOnly />
        )}
        {managers.data ? (
          <Select label={t("warehouses.manager")} disabled={readOnly} error={serverErrors.managerId} {...form.register("managerId")}>
            <option value="">{t("warehouses.noManager")}</option>
            {managers.data.map((user) => (
              <option key={user.id} value={user.id}>
                {user.fullName}
              </option>
            ))}
          </Select>
        ) : (
          <Input label={t("warehouses.manager")} disabled value={current?.manager?.fullName ?? t("warehouses.noManager")} readOnly />
        )}
        <div className="sm:col-span-2">
          <Checkbox label={t("warehouses.isMain")} description={t("warehouses.isMainHint")} disabled={readOnly || Boolean(current?.isMain)} {...form.register("isMain")} />
        </div>
      </FormSection>
      {showRules ? (
        <FormSection title={t("warehouses.settings.rules")} columns={1}>
          <Checkbox
            label={t("warehouses.negativeStock")}
            description={canSetNegative ? t("warehouses.negativeStockHint") : t("warehouses.negativeStockNeedsSetting")}
            disabled={readOnly || (!canSetNegative && !current?.allowNegativeStock)}
            {...form.register("allowNegativeStock")}
          />
          {negative ? <ErrorNotice message={t("warehouses.negativeStockWarning")} /> : null}
        </FormSection>
      ) : null}
    </div>
  );
}

/** La création : un modal, puis la fiche. */
export function WarehouseCreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (warehouse: WarehouseRow) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const form = useWarehouseForm({ code: "", name: "", nameAr: "", address: "", city: "", phone: "", branchId: "", managerId: "", isMain: false, allowNegativeStock: false });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setServerErrors({});
    try {
      const created = await api<WarehouseRow>("/entrepots", { method: "POST", body: toWarehousePayload(values, "create") });
      toast.success(t("warehouses.created"));
      onCreated(created);
    } catch (error) {
      if (error instanceof ApiError) setServerErrors(error.fieldErrors());
      setFormError(apiErrorMessage(error, t));
    }
  });

  return (
    <Modal
      open
      size="lg"
      title={t("warehouses.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="warehouse-create-form" loading={form.formState.isSubmitting}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <form id="warehouse-create-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError ? <ErrorNotice message={formError} /> : null}
        <WarehouseFormFields form={form} serverErrors={serverErrors} showRules={false} />
      </form>
    </Modal>
  );
}
