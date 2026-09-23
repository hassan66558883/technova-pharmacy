import { zodResolver } from "@hookform/resolvers/zod";
import { MAX_GENERATED_LOCATIONS, generatedLocationCodes } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Rows3, Search, Tags, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { ApiError, api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { LocationLabelsSheet } from "./LocationLabelsSheet";
import { ZoneTypeBadge } from "./WarehouseZonesTab";
import { localizedName, type LocationRow, type WarehouseRow, type ZoneRow } from "./types";

const part = z.string().trim().max(20).optional();
const locationFormSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._\-/]+$/),
  zoneId: z.string().optional(),
  aisle: part,
  rack: part,
  shelf: part,
  bin: part,
  barcode: z.string().trim().max(60).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
type LocationValues = z.infer<typeof locationFormSchema>;

const generateFormSchema = z.object({
  zoneId: z.string().optional(),
  prefix: z.string().trim().max(6).regex(/^[A-Za-z0-9]*$/),
  aisles: z.coerce.number().int().min(1).max(26),
  shelves: z.coerce.number().int().min(1).max(99),
  bins: z.coerce.number().int().min(1).max(99),
});
type GenerateValues = z.infer<typeof generateFormSchema>;

export function WarehouseLocationsTab({ warehouse, onPrintingChange }: { warehouse: WarehouseRow; onPrintingChange: (printing: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [modal, setModal] = useState<LocationRow | "new" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [labels, setLabels] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LocationRow | null>(null);

  useEffect(() => {
    onPrintingChange(labels);
    return () => onPrintingChange(false);
  }, [labels, onPrintingChange]);

  const zones = useQuery({ queryKey: ["warehouse", warehouse.id, "zones"], queryFn: () => api<ZoneRow[]>(`/entrepots/${warehouse.id}/zones`) });
  const locations = useQuery({
    queryKey: ["warehouse", warehouse.id, "locations", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<LocationRow>(`/entrepots/${warehouse.id}/emplacements`, { query: { page: list.page, pageSize: list.pageSize, q: list.q, ...list.filters } }),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["warehouse", warehouse.id] });
    void queryClient.invalidateQueries({ queryKey: ["warehouses"] });
  };

  const remove = useMutation({
    mutationFn: (location: LocationRow) => api(`/entrepots/${warehouse.id}/emplacements/${location.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("warehouses.location.deleted"));
      setDeleteTarget(null);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const zoneFilter = list.filters.zoneId ?? "";

  if (labels) return <LocationLabelsSheet warehouseId={warehouse.id} zoneId={zoneFilter || null} onClose={() => setLabels(false)} />;

  return (
    <>
      <Toolbar>
        <div className="relative w-full max-w-xs">
          <Input label={t("common.search")} placeholder={t("warehouses.location.searchPlaceholder")} value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
          <Search className="text-ink-400 pointer-events-none absolute end-3 bottom-3 size-4" aria-hidden />
        </div>
        <Select label={t("warehouses.location.zone")} value={zoneFilter} onChange={(e) => list.setFilter("zoneId", e.target.value || null)} wrapperClassName="w-52">
          <option value="">{t("warehouses.location.allZones")}</option>
          {(zones.data ?? []).map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.code} · {localizedName(zone, i18n.language)}
            </option>
          ))}
        </Select>
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value || null)} wrapperClassName="w-36">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
        <div className="ms-auto flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<Tags className="size-4" aria-hidden />} onClick={() => setLabels(true)}>
            {t("warehouses.location.labels")}
          </Button>
          {can("locations.create") ? (
            <>
              <Button variant="secondary" size="sm" icon={<Rows3 className="size-4" aria-hidden />} onClick={() => setGenerating(true)}>
                {t("warehouses.location.generate")}
              </Button>
              <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setModal("new")}>
                {t("warehouses.location.new")}
              </Button>
            </>
          ) : null}
        </div>
      </Toolbar>

      {locations.isLoading ? (
        <TableSkeleton columns={6} />
      ) : locations.error ? (
        <ErrorNotice message={apiErrorMessage(locations.error, t)} />
      ) : (locations.data?.data.length ?? 0) === 0 ? (
        <EmptyState title={t("warehouses.location.noLocations")} description={t("warehouses.location.noLocationsHint")} />
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("common.code")}</Th>
              <Th>{t("warehouses.location.zone")}</Th>
              <Th>{t("warehouses.location.aisle")}</Th>
              <Th>{t("warehouses.location.rack")}</Th>
              <Th>{t("warehouses.location.shelf")}</Th>
              <Th>{t("warehouses.location.bin")}</Th>
              <Th>{t("warehouses.location.barcode")}</Th>
              <Th>{t("common.status")}</Th>
              {can("locations.update") || can("locations.delete") ? <Th align="end">{t("common.actions")}</Th> : null}
            </tr>
          </thead>
          <tbody>
            {locations.data!.data.map((location) => (
              <Tr key={location.id}>
                <Td className="text-ink-900 font-mono text-xs font-semibold">{location.code}</Td>
                <Td>{location.zone ? <ZoneTypeBadge zone={{ zoneType: location.zone.zoneType, tempMin: null, tempMax: null }} /> : <span className="text-ink-400 text-xs">{t("warehouses.location.noZone")}</span>}</Td>
                <Td>{location.aisle ?? "—"}</Td>
                <Td>{location.rack ?? "—"}</Td>
                <Td>{location.shelf ?? "—"}</Td>
                <Td>{location.bin ?? "—"}</Td>
                <Td className="font-mono text-xs">{location.barcode ?? "—"}</Td>
                <Td>
                  <StatusBadge status={location.status} />
                </Td>
                {can("locations.update") || can("locations.delete") ? (
                  <Td align="end">
                    <div className="flex justify-end gap-1">
                      {can("locations.update") ? <IconButton label={t("common.edit")} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setModal(location)} /> : null}
                      {can("locations.delete") ? <IconButton label={t("common.delete")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setDeleteTarget(location)} /> : null}
                    </div>
                  </Td>
                ) : null}
              </Tr>
            ))}
          </tbody>
          {locations.data ? (
            <tfoot>
              <tr>
                <td colSpan={9}>
                  <Pagination page={locations.data.meta.page} pageSize={locations.data.meta.pageSize} total={locations.data.meta.total} totalPages={locations.data.meta.totalPages} onPageChange={list.setPage} />
                </td>
              </tr>
            </tfoot>
          ) : null}
        </TableShell>
      )}

      {modal ? (
        <LocationModal
          warehouse={warehouse}
          zones={zones.data ?? []}
          location={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            invalidate();
          }}
        />
      ) : null}
      {generating ? (
        <GenerateModal
          warehouseId={warehouse.id}
          zones={zones.data ?? []}
          onClose={() => setGenerating(false)}
          onDone={() => {
            setGenerating(false);
            invalidate();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleteTarget !== null}
        title={t("warehouses.location.deleteTitle")}
        message={t("warehouses.location.deleteConfirm", { code: deleteTarget?.code })}
        destructive
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget)}
      />
    </>
  );
}

function LocationModal({ warehouse, zones, location, onClose, onSaved }: { warehouse: WarehouseRow; zones: ZoneRow[]; location: LocationRow | null; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const form = useForm<LocationValues>({
    resolver: zodResolver(locationFormSchema),
    defaultValues: location
      ? { code: location.code, zoneId: location.zoneId ?? "", aisle: location.aisle ?? "", rack: location.rack ?? "", shelf: location.shelf ?? "", bin: location.bin ?? "", barcode: location.barcode ?? "", status: location.status as "ACTIVE" | "INACTIVE" }
      : { code: "", zoneId: "", aisle: "", rack: "", shelf: "", bin: "", barcode: "" },
  });
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setServerErrors({});
    const body = {
      code: values.code,
      zoneId: values.zoneId || null,
      aisle: values.aisle || null,
      rack: values.rack || null,
      shelf: values.shelf || null,
      bin: values.bin || null,
      barcode: values.barcode || null,
      ...(location && values.status ? { status: values.status } : {}),
    };
    try {
      if (location) await api(`/entrepots/${warehouse.id}/emplacements/${location.id}`, { method: "PATCH", body });
      else await api(`/entrepots/${warehouse.id}/emplacements`, { method: "POST", body });
      toast.success(t("warehouses.location.saved"));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError) setServerErrors(error.fieldErrors());
      setFormError(apiErrorMessage(error, t));
    }
  });

  return (
    <Modal
      open
      title={location ? t("warehouses.location.edit") : t("warehouses.location.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="location-form" loading={form.formState.isSubmitting}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="location-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {formError ? (
          <div className="sm:col-span-2">
            <ErrorNotice message={formError} />
          </div>
        ) : null}
        <Input label={t("common.code")} required error={serverErrors.code ?? (errors.code ? t("common.required") : undefined)} {...form.register("code")} />
        <Select label={t("warehouses.location.zone")} error={serverErrors.zoneId} {...form.register("zoneId")}>
          <option value="">{t("warehouses.location.noZone")}</option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.code} · {localizedName(zone, i18n.language)}
            </option>
          ))}
        </Select>
        <Input label={t("warehouses.location.aisle")} error={serverErrors.aisle} {...form.register("aisle")} />
        <Input label={t("warehouses.location.rack")} error={serverErrors.rack} {...form.register("rack")} />
        <Input label={t("warehouses.location.shelf")} error={serverErrors.shelf} {...form.register("shelf")} />
        <Input label={t("warehouses.location.bin")} error={serverErrors.bin} {...form.register("bin")} />
        <Input label={t("warehouses.location.barcode")} hint={t("warehouses.location.barcodeHint")} placeholder={`WH-${warehouse.code}-…`} error={serverErrors.barcode} wrapperClassName="sm:col-span-2" {...form.register("barcode")} />
        {location ? (
          <Select label={t("common.status")} {...form.register("status")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
      </form>
    </Modal>
  );
}

function GenerateModal({ warehouseId, zones, onClose, onDone }: { warehouseId: string; zones: ZoneRow[]; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<z.input<typeof generateFormSchema>, unknown, GenerateValues>({
    resolver: zodResolver(generateFormSchema),
    defaultValues: { zoneId: "", prefix: "", aisles: 1, shelves: 4, bins: 6 },
  });
  const errors = form.formState.errors as Record<string, { message?: string } | undefined>;
  const watched = form.watch();
  const preview = (() => {
    const parsed = generateFormSchema.safeParse(watched);
    if (!parsed.success) return null;
    const count = parsed.data.aisles * parsed.data.shelves * parsed.data.bins;
    if (count > MAX_GENERATED_LOCATIONS) return null;
    const codes = generatedLocationCodes({ ...parsed.data, prefix: parsed.data.prefix.toUpperCase(), zoneId: null });
    return { count, first: codes[0]?.code ?? "", last: codes.at(-1)?.code ?? "" };
  })();

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await api<{ created: number; skipped: number }>(`/entrepots/${warehouseId}/emplacements/generer`, {
        method: "POST",
        body: { zoneId: values.zoneId || null, prefix: values.prefix, aisles: values.aisles, shelves: values.shelves, bins: values.bins },
      });
      toast.success(t("warehouses.location.generated", { created: result.created, skipped: result.skipped }));
      onDone();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  return (
    <Modal
      open
      title={t("warehouses.location.generateTitle")}
      description={t("warehouses.location.generateHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="generate-form" loading={form.formState.isSubmitting} disabled={!preview}>
            {t("warehouses.location.generate")}
          </Button>
        </>
      }
    >
      <form id="generate-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-3" noValidate>
        {formError ? (
          <div className="sm:col-span-3">
            <ErrorNotice message={formError} />
          </div>
        ) : null}
        <Select label={t("warehouses.location.zone")} wrapperClassName="sm:col-span-2" {...form.register("zoneId")}>
          <option value="">{t("warehouses.location.noZone")}</option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.code} · {localizedName(zone, i18n.language)}
            </option>
          ))}
        </Select>
        <Input label={t("warehouses.location.prefix")} hint={t("warehouses.location.prefixHint")} maxLength={6} error={errors.prefix ? t("errors.validation") : undefined} {...form.register("prefix")} />
        <Input label={t("warehouses.location.aisles")} type="number" min={1} max={26} required error={errors.aisles ? t("errors.validation") : undefined} {...form.register("aisles")} />
        <Input label={t("warehouses.location.shelves")} type="number" min={1} max={99} required error={errors.shelves ? t("errors.validation") : undefined} {...form.register("shelves")} />
        <Input label={t("warehouses.location.bins")} type="number" min={1} max={99} required error={errors.bins ? t("errors.validation") : undefined} {...form.register("bins")} />
        <p className="text-ink-600 bg-ink-50 rounded-lg px-3 py-2 text-sm sm:col-span-3">
          {preview ? t("warehouses.location.preview", { count: preview.count, first: preview.first, last: preview.last }) : t("errors.validation")}
        </p>
      </form>
    </Modal>
  );
}
