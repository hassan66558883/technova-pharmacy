import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserRound } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea } from "@/components/ui/Field";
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
import { formatDate } from "@/utils/format";
import { expiryTone, type DriverRow, type ExpiryState } from "./types";

/** Une échéance et son état : la date, colorée selon qu'elle est saine, imminente ou dépassée. */
export function ExpiryBadge({ date, state, daysLeft }: { date: string | null; state: ExpiryState; daysLeft: number | null }) {
  const { t } = useTranslation();
  if (!date) return <span className="text-ink-400">—</span>;
  return (
    <Badge tone={expiryTone(state)} dot>
      {formatDate(date)}
      {state === "EXPIRING" ? ` · ${t("deliveries.fleet.inDays", { count: daysLeft ?? 0 })}` : state === "EXPIRED" ? ` · ${t("deliveries.fleet.expired")}` : ""}
    </Badge>
  );
}

export function DriversPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const list = useListQuery();
  const [editing, setEditing] = useState<DriverRow | "new" | null>(null);

  const drivers = useQuery({
    queryKey: ["fleet", "drivers", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<DriverRow>("/logistique/chauffeurs", { query: { page: list.page, pageSize: list.pageSize, q: list.q, status: list.filters.status } }),
  });
  const rows = drivers.data?.data ?? [];

  return (
    <>
      <PageHeader
        title={t("deliveries.drivers.title")}
        subtitle={t("deliveries.drivers.subtitle")}
        actions={can("deliveries.create") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("deliveries.drivers.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("deliveries.drivers.searchPlaceholder")} />
        <Select label={t("common.status")} value={list.filters.status ?? ""} onChange={(e) => list.setFilter("status", e.target.value)} wrapperClassName="w-40">
          <option value="">{t("common.all")}</option>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
      </Toolbar>
      {drivers.isLoading ? (
        <TableSkeleton columns={6} />
      ) : drivers.error ? (
        <ErrorNotice message={apiErrorMessage(drivers.error, t)} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={<UserRound className="size-6" aria-hidden />} title={t("deliveries.drivers.empty")} description={t("deliveries.drivers.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="56rem">
          <thead>
            <tr>
              <Th>{t("common.name")}</Th>
              <Th>{t("common.phone")}</Th>
              <Th>{t("deliveries.drivers.license")}</Th>
              <Th>{t("deliveries.drivers.licenseExpiresAt")}</Th>
              <Th>{t("deliveries.drivers.account")}</Th>
              <Th align="end">{t("deliveries.fleet.openDeliveries")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("deliveries.update") ? () => setEditing(row) : undefined}>
                <Td className="text-ink-900 font-semibold">{row.name}</Td>
                <Td className="tabular">{row.phone ?? "—"}</Td>
                <Td className="font-mono text-xs">{row.licenseNumber ?? "—"}</Td>
                <Td>
                  <ExpiryBadge date={row.licenseExpiresAt} state={row.licenseState} daysLeft={row.licenseDaysLeft} />
                </Td>
                <Td className="text-xs">{row.user ? `${row.user.fullName} · ${row.user.email}` : t("deliveries.drivers.noAccount")}</Td>
                <Td align="end" className="tabular">{row.openDeliveries}</Td>
                <Td>
                  <StatusBadge status={row.status} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {drivers.data ? <Pagination {...drivers.data.meta} onPageChange={list.setPage} /> : null}
      {editing ? <DriverModal driver={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function DriverModal({ driver, onClose }: { driver: DriverRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(driver?.name ?? "");
  const [phone, setPhone] = useState(driver?.phone ?? "");
  const [licenseNumber, setLicenseNumber] = useState(driver?.licenseNumber ?? "");
  const [licenseExpiresAt, setLicenseExpiresAt] = useState(driver?.licenseExpiresAt ?? "");
  const [userId, setUserId] = useState(driver?.userId ?? "");
  const [status, setStatus] = useState(driver?.status ?? "ACTIVE");
  const [notes, setNotes] = useState(driver?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const accounts = useQuery({
    queryKey: ["fleet", "driver-accounts", driver?.id ?? null],
    queryFn: () => api<Array<{ id: string; fullName: string; email: string }>>("/logistique/chauffeurs/comptes", { query: { driverId: driver?.id } }),
  });

  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), phone: phone.trim() || null, licenseNumber: licenseNumber.trim() || null, licenseExpiresAt: licenseExpiresAt || null, userId: userId || null, status, notes: notes.trim() || null };
      return driver ? api<DriverRow>(`/logistique/chauffeurs/${driver.id}`, { method: "PATCH", body }) : api<DriverRow>("/logistique/chauffeurs", { method: "POST", body });
    },
    onSuccess: () => {
      toast.success(t(driver ? "deliveries.drivers.saved" : "deliveries.drivers.created"));
      void queryClient.invalidateQueries({ queryKey: ["fleet"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  return (
    <Modal
      open
      title={driver ? t("deliveries.drivers.edit") : t("deliveries.drivers.new")}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={name.trim().length < 2} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label={t("common.name")} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        <Input label={t("common.phone")} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        <Input label={t("deliveries.drivers.license")} value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} />
        <Input type="date" label={t("deliveries.drivers.licenseExpiresAt")} value={licenseExpiresAt} onChange={(e) => setLicenseExpiresAt(e.target.value)} />
        <Select label={t("deliveries.drivers.account")} value={userId} onChange={(e) => setUserId(e.target.value)} hint={t("deliveries.drivers.accountHint")}>
          <option value="">{t("deliveries.drivers.noAccount")}</option>
          {(accounts.data ?? []).map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName} · {u.email}
            </option>
          ))}
        </Select>
        <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ACTIVE">{t("status.ACTIVE")}</option>
          <option value="INACTIVE">{t("status.INACTIVE")}</option>
        </Select>
        <Textarea label={t("deliveries.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
        {error ? <div className="sm:col-span-2"><ErrorNotice message={error} /></div> : null}
      </div>
    </Modal>
  );
}
