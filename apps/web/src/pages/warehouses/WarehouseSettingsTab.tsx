import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SectionCard } from "@/components/ui/Cards";
import { ConfirmDialog } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { ApiError, api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { WarehouseFormFields, toWarehousePayload, useWarehouseForm, warehouseToValues, type WarehouseFormValues } from "./WarehouseForm";
import type { WarehouseRow } from "./types";

export function WarehouseSettingsTab({ warehouse }: { warehouse: WarehouseRow }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const form = useWarehouseForm(warehouseToValues(warehouse));
  const readOnly = !can("warehouses.update");

  useEffect(() => {
    form.reset(warehouseToValues(warehouse));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warehouse]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["warehouse", warehouse.id] });
    void queryClient.invalidateQueries({ queryKey: ["warehouses"] });
  };

  const save = useMutation({
    mutationFn: (values: WarehouseFormValues) => api<WarehouseRow>(`/entrepots/${warehouse.id}`, { method: "PATCH", body: toWarehousePayload(values, "update") }),
    onSuccess: () => {
      toast.success(t("warehouses.saved"));
      setServerErrors({});
      setFormError(null);
      invalidate();
    },
    onError: (error) => {
      if (error instanceof ApiError) setServerErrors(error.fieldErrors());
      setFormError(apiErrorMessage(error, t));
    },
  });

  const setStatus = useMutation({
    mutationFn: (status: "ACTIVE" | "INACTIVE") => api(`/entrepots/${warehouse.id}/statut`, { method: "POST", body: { status } }),
    onSuccess: () => {
      toast.success(t("warehouses.statusChanged"));
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const archive = useMutation({
    mutationFn: () => api(`/entrepots/${warehouse.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("warehouses.archived"));
      void queryClient.invalidateQueries({ queryKey: ["warehouses"] });
      navigate("/entrepots");
    },
    onError: (error) => {
      setArchiving(false);
      toast.error(apiErrorMessage(error, t));
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex flex-col gap-5">
        {formError ? <ErrorNotice message={formError} /> : null}
        <WarehouseFormFields form={form} serverErrors={serverErrors} readOnly={readOnly} current={warehouse} />
        {!readOnly ? (
          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
              {t("common.save")}
            </Button>
          </div>
        ) : null}
      </form>

      {!readOnly ? (
        <SectionCard title={t("warehouses.settings.status")} subtitle={t("warehouses.settings.statusHint")} bodyClassName="flex flex-wrap items-center justify-between gap-3 p-5">
          <StatusBadge status={warehouse.status} />
          <div className="flex flex-wrap gap-2">
            {warehouse.status === "ACTIVE" ? (
              <Button variant="secondary" size="sm" disabled={warehouse.isMain} loading={setStatus.isPending} onClick={() => setStatus.mutate("INACTIVE")}>
                {t("warehouses.deactivate")}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" loading={setStatus.isPending} onClick={() => setStatus.mutate("ACTIVE")}>
                {t("warehouses.activate")}
              </Button>
            )}
            {can("warehouses.delete") ? (
              <Button variant="danger" size="sm" icon={<Archive className="size-4" aria-hidden />} disabled={warehouse.isMain} onClick={() => setArchiving(true)}>
                {t("warehouses.archive")}
              </Button>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      <ConfirmDialog
        open={archiving}
        title={t("warehouses.archiveTitle")}
        message={t("warehouses.archiveConfirm", { name: warehouse.name })}
        destructive
        loading={archive.isPending}
        onCancel={() => setArchiving(false)}
        onConfirm={() => archive.mutate()}
      />
    </div>
  );
}
