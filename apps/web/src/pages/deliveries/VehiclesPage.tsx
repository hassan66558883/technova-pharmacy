import { VEHICLE_STATUSES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Snowflake, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { SearchBox } from "@/pages/stock/shared";
import { formatNumber } from "@/utils/format";
import { ExpiryBadge } from "./DriversPage";
import type { VehicleRow } from "./types";

export function VehiclesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [editing, setEditing] = useState<VehicleRow | "new" | null>(null);

  const vehicles = useQuery({
    queryKey: ["fleet", "vehicles", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<VehicleRow>("/logistique/vehicules", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status, refrigerated: list.filters.refrigerated } }),
  });
  const rows = vehicles.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("deliveries.vehicles.title")}
        subtitle={t("deliveries.vehicles.subtitle")}
        actions={can("deliveries.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("deliveries.vehicles.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("deliveries.vehicles.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-44">
          <option value="">{t("common.all")}</option>
          {VEHICLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select label={t("deliveries.vehicles.refrigerated")} value={list.filters.refrigerated ?? ""} onChange={(e) => list.setFilter("refrigerated", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          <option value="true">{t("deliveries.vehicles.refrigeratedOnly")}</option>
        </Select>
      </Toolbar>
      {vehicles.isLoading ? (
        <TableSkeleton columns={7} />
      ) : vehicles.error ? (
        <ErrorNotice message={apiErrorMessage(vehicles.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={<Truck className="size-6" aria-hidden />} title={t("deliveries.vehicles.empty")} description={t("deliveries.vehicles.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="60rem">
          <thead>
            <tr>
              <Th>{t("deliveries.vehicles.plate")}</Th>
              <Th>{t("deliveries.vehicles.model")}</Th>
              <Th align="end">{t("deliveries.vehicles.capacity")}</Th>
              <Th>{t("deliveries.vehicles.insurance")}</Th>
              <Th>{t("deliveries.vehicles.inspection")}</Th>
              <Th align="end">{t("deliveries.fleet.openDeliveries")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("deliveries.update") ? () => setEditing(row) : undefined}>
                <Td className="text-ink-900 font-mono font-semibold">
                  {row.plateNumber}
                  {row.refrigerated ? (
                    <Badge tone="info" className="ms-2">
                      <Snowflake className="size-3" aria-hidden />
                      {t("deliveries.vehicles.refrigerated")}
                    </Badge>
                  ) : null}
                </Td>
                <Td>{row.model ?? "—"}</Td>
                <Td align="end" className="tabular">{row.capacityKg ? `${formatNumber(row.capacityKg)} kg` : "—"}</Td>
                <Td>
                  <ExpiryBadge date={row.insuranceExpiresAt} state={row.insuranceState} daysLeft={row.insuranceDaysLeft} />
                </Td>
                <Td>
                  <ExpiryBadge date={row.inspectionExpiresAt} state={row.inspectionState} daysLeft={row.inspectionDaysLeft} />
                </Td>
                <Td align="end" className="tabular">{row.openDeliveries}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {vehicles.data ? <Pagination {...vehicles.data.meta} onPageChange={list.setPage} /> : null}
      {editing ? <VehicleModal vehicle={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function VehicleModal({ vehicle, onClose }: { vehicle: VehicleRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [plateNumber, setPlate] = useState(vehicle?.plateNumber ?? "");
  const [model, setModel] = useState(vehicle?.model ?? "");
  const [capacityKg, setCapacity] = useState(vehicle?.capacityKg ?? "");
  const [refrigerated, setRefrigerated] = useState(vehicle?.refrigerated ?? false);
  const [insuranceExpiresAt, setInsurance] = useState(vehicle?.insuranceExpiresAt ?? "");
  const [inspectionExpiresAt, setInspection] = useState(vehicle?.inspectionExpiresAt ?? "");
  const [status, setStatus] = useState(vehicle?.status ?? "ACTIVE");
  const [notes, setNotes] = useState(vehicle?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = { plateNumber: plateNumber.trim(), model: model.trim() || null, capacityKg: capacityKg.trim() || null, refrigerated, insuranceExpiresAt: insuranceExpiresAt || null, inspectionExpiresAt: inspectionExpiresAt || null, status, notes: notes.trim() || null };
      return vehicle ? api<VehicleRow>(`/logistique/vehicules/${vehicle.id}`, { method: "PATCH", body }) : api<VehicleRow>("/logistique/vehicules", { method: "POST", body });
    },
    onSuccess: () => {
      toast.success(t(vehicle ? "deliveries.vehicles.saved" : "deliveries.vehicles.created"));
      void queryClient.invalidateQueries({ queryKey: ["fleet"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={vehicle ? t("deliveries.vehicles.edit") : t("deliveries.vehicles.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={plateNumber.trim().length < 2} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("deliveries.vehicles.plate")} value={plateNumber} onChange={(e) => setPlate(e.target.value.toUpperCase())} required autoFocus className="font-mono" />
        <Input label={t("deliveries.vehicles.model")} value={model} onChange={(e) => setModel(e.target.value)} />
        <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("deliveries.vehicles.capacity")} value={capacityKg} onChange={(e) => setCapacity(e.target.value)} hint={t("deliveries.vehicles.capacityHint")} />
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          {VEHICLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Input type="date" label={t("deliveries.vehicles.insurance")} value={insuranceExpiresAt} onChange={(e) => setInsurance(e.target.value)} />
        <Input type="date" label={t("deliveries.vehicles.inspection")} value={inspectionExpiresAt} onChange={(e) => setInspection(e.target.value)} />
        <div className="sm:col-span-2">
          <Checkbox label={t("deliveries.vehicles.refrigerated")} description={t("deliveries.vehicles.refrigeratedHint")} checked={refrigerated} onChange={(e) => setRefrigerated(e.target.checked)} />
        </div>
        <Textarea label={t("deliveries.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}
