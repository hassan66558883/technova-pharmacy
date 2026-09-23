import { zodResolver } from "@hookform/resolvers/zod";
import { WAREHOUSE_ZONE_TYPES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { ApiError, api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatTemperatureRange, localizedName, zoneTone, type ZoneRow } from "./types";

const zoneFormSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._\-/]+$/),
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).optional(),
  zoneType: z.enum(WAREHOUSE_ZONE_TYPES),
  tempMin: z.string().trim().regex(/^(-?\d{1,3}(\.\d)?)?$/).optional(),
  tempMax: z.string().trim().regex(/^(-?\d{1,3}(\.\d)?)?$/).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
type ZoneValues = z.infer<typeof zoneFormSchema>;

export function ZoneTypeBadge({ zone }: { zone: { zoneType: string; tempMin: string | null; tempMax: string | null } }) {
  const { t } = useTranslation();
  const range = formatTemperatureRange(zone.tempMin, zone.tempMax);
  return (
    <Badge tone={zoneTone(zone.zoneType)} dot>
      {t(`warehouses.zoneTypes.${zone.zoneType}`, { defaultValue: zone.zoneType })}
      {range ? ` · ${range}` : ""}
    </Badge>
  );
}

export function WarehouseZonesTab({ warehouseId }: { warehouseId: string }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [modal, setModal] = useState<ZoneRow | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ZoneRow | null>(null);

  const zones = useQuery({ queryKey: ["warehouse", warehouseId, "zones"], queryFn: () => api<ZoneRow[]>(`/entrepots/${warehouseId}/zones`) });
  const editable = can("warehouses.update");
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["warehouse", warehouseId] });
    void queryClient.invalidateQueries({ queryKey: ["warehouses"] });
  };

  const remove = useMutation({
    mutationFn: (zone: ZoneRow) => api(`/entrepots/${warehouseId}/zones/${zone.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("warehouses.zone.deleted"));
      setDeleteTarget(null);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  return (
    <>
      {editable ? (
        <div className="mb-4 flex justify-end">
          <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
            {t("warehouses.zone.new")}
          </Button>
        </div>
      ) : null}
      {zones.isLoading ? (
        <TableSkeleton />
      ) : zones.error ? (
        <ErrorNotice message={apiErrorMessage(zones.error, t)} />
      ) : (zones.data ?? []).length === 0 ? (
        <EmptyState title={t("warehouses.zone.noZones")} />
      ) : (
        <TableShell>
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("common.name")}</Th>
              <Th>{t("warehouses.zone.type")}</Th>
              <Th align="end">{t("warehouses.locations")}</Th>
              <Th>{t("common.status")}</Th>
              {editable ? <Th align="end">{t("common.actions")}</Th> : null}
            </tr>
          </thead>
          <tbody>
            {(zones.data ?? []).map((zone) => (
              <Tr key={zone.id}>
                <Td className="font-mono text-xs">{zone.code}</Td>
                <Td>
                  <span className="text-ink-900 font-semibold">{localizedName(zone, i18n.language)}</span>
                  {i18n.language !== "ar" && zone.nameAr ? <span className="text-ink-500 block text-xs">{zone.nameAr}</span> : null}
                </Td>
                <Td>
                  <ZoneTypeBadge zone={zone} />
                </Td>
                <Td align="end" className="tabular">
                  {zone.locationCount}
                </Td>
                <Td>
                  <StatusBadge status={zone.status} />
                </Td>
                {editable ? (
                  <Td align="end">
                    <div className="flex justify-end gap-1">
                      <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(zone)} />
                      <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} disabled={zone.locationCount > 0} onClick={() => setDeleteTarget(zone)} />
                    </div>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {modal ? (
        <ZoneModal
          warehouseId={warehouseId}
          zone={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleteTarget !== null}
        title={t("warehouses.zone.deleteTitle")}
        message={t("warehouses.zone.deleteConfirm", { name: deleteTarget?.name })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget)}
      />
    </>
  );
}

function ZoneModal({ warehouseId, zone, onClose, onSaved }: { warehouseId: string; zone: ZoneRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const form = useForm<ZoneValues>({
    resolver: zodResolver(zoneFormSchema),
    defaultValues: zone
      ? { code: zone.code, name: zone.name, nameAr: zone.nameAr ?? "", zoneType: zone.zoneType as ZoneValues["zoneType"], tempMin: zone.tempMin ?? "", tempMax: zone.tempMax ?? "", status: zone.status as "ACTIVE" | "INACTIVE" }
      : { code: "", name: "", nameAr: "", zoneType: "STANDARD", tempMin: "", tempMax: "" },
  });
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setServerErrors({});
    const body = {
      code: values.code,
      name: values.name,
      nameAr: values.nameAr || null,
      zoneType: values.zoneType,
      tempMin: values.tempMin || null,
      tempMax: values.tempMax || null,
      ...(zone && values.status ? { status: values.status } : {}),
    };
    try {
      if (zone) await api(`/entrepots/${warehouseId}/zones/${zone.id}`, { method: "PATCH", body });
      else await api(`/entrepots/${warehouseId}/zones`, { method: "POST", body });
      toast.success(t("warehouses.zone.saved"));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError) setServerErrors(error.fieldErrors());
      setFormError(apiErrorMessage(error, t));
    }
  });

  return (
    <Modal
      open
      title={zone ? t("warehouses.zone.edit") : t("warehouses.zone.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="zone-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="zone-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <div className="sm:col-span-2">
            <ErrorNotice message={formError} />
          </div>
        ) : null}
        <Input label={t("common.code")} required error={serverErrors.code ?? (errors.code ? t("common.required") : undefined)} {...form.register("code")} />
        <Select label={t("warehouses.zone.type")} required error={serverErrors.zoneType} {...form.register("zoneType")}>
          {WAREHOUSE_ZONE_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`warehouses.zoneTypes.${type}`)}
            </option>
          ))}
        </Select>
        <Input label={t("common.name")} required error={serverErrors.name ?? (errors.name ? t("common.required") : undefined)} {...form.register("name")} />
        <Input label={t("warehouses.nameAr")} dir="rtl" error={serverErrors.nameAr} {...form.register("nameAr")} />
        <Input label={t("warehouses.zone.tempMin")} inputMode="decimal" placeholder="2.0" error={serverErrors.tempMin ?? (errors.tempMin ? t("errors.validation") : undefined)} {...form.register("tempMin")} />
        <Input label={t("warehouses.zone.tempMax")} inputMode="decimal" placeholder="8.0" error={serverErrors.tempMax ?? (errors.tempMax ? t("errors.validation") : undefined)} {...form.register("tempMax")} />
        {zone ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
      </form>
    </Modal>
  );
}
