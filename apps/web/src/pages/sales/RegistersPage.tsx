import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDateTime } from "@/utils/format";
import type { CashRegisterRow, RefLite } from "./types";

/** Postes de caisse (§13) : chacun vend depuis un entrepôt de son agence et verse ses espèces dans un tiroir. */
export function RegistersPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [editing, setEditing] = useState<CashRegisterRow | "new" | null>(null);
  const registers = useQuery({ queryKey: ["pos", "registers", "all"], queryFn: () => api<CashRegisterRow[]>("/caisse/postes", { query: { includeInactive: true } }) });
  const rows = registers.data ?? [];
  return (
    <>
      <PageHeader
        title={t("sales.registers.title")}
        subtitle={t("sales.registers.subtitle")}
        actions={can("pos.manage") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("sales.registers.new")}</Button> : null}
      />
      {registers.error ? (
        <ErrorNotice message={apiErrorMessage(registers.error, t)} />
      ) : registers.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card"><EmptyState title={t("sales.pos.noRegister")} description={t("sales.pos.noRegisterHint")} /></div>
      ) : (
        <TableShell minWidth="52rem">
          <thead>
            <tr>
              <Th>{t("sales.registers.code")}</Th>
              <Th>{t("sales.registers.name")}</Th>
              <Th>{t("sales.registers.branch")}</Th>
              <Th>{t("sales.common.warehouse")}</Th>
              <Th>{t("sales.registers.drawer")}</Th>
              <Th>{t("sales.registers.session")}</Th>
              <Th>{t("common.status")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={can("pos.manage") ? () => setEditing(row) : undefined}>
                <Td className="text-ink-900 font-semibold">{row.code}</Td>
                <Td>{row.name}</Td>
                <Td>{row.branch.name}</Td>
                <Td>{row.warehouse.name}</Td>
                <Td>{row.cashAccount?.name ?? <span className="text-ink-400">—</span>}</Td>
                <Td className="text-xs">{row.openSession ? t("sales.registers.openSince", { number: row.openSession.number, date: formatDateTime(row.openSession.openedAt), name: row.openSession.openedBy.fullName }) : "—"}</Td>
                <Td><StatusBadge status={row.status} /></Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {editing ? <RegisterFormModal register={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function RegisterFormModal({ register, onClose }: { register: CashRegisterRow | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(register?.branch.id ?? user?.branchId ?? user?.branches[0]?.id ?? "");
  const [code, setCode] = useState(register?.code ?? "");
  const [name, setName] = useState(register?.name ?? "");
  const [warehouseId, setWarehouseId] = useState(register?.warehouse.id ?? "");
  const [cashAccountId, setCashAccountId] = useState(register?.cashAccount?.id ?? "");
  const [status, setStatus] = useState(register?.status ?? "ACTIVE");
  const [error, setError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ["pos", "register-warehouses", branchId],
    queryFn: () => apiList<RefLite>("/entrepots", { query: { branchId, pageSize: 200, status: "ACTIVE" } }),
    enabled: Boolean(branchId),
  });
  const drawers = useQuery({
    queryKey: ["pos", "register-drawers"],
    queryFn: () => apiList<RefLite & { branchId?: string | null }>("/finance/caisses", { query: { pageSize: 200 } }),
    retry: false,
  });

  const save = useMutation({
    mutationFn: () =>
      register
        ? api<CashRegisterRow>(`/caisse/postes/${register.id}`, { method: "PATCH", body: { name: name.trim(), warehouseId, cashAccountId: cashAccountId || null, status } })
        : api<CashRegisterRow>("/caisse/postes", { method: "POST", body: { branchId, code: code.trim(), name: name.trim(), warehouseId, cashAccountId: cashAccountId || null } }),
    onSuccess: (saved) => {
      toast.success(t("sales.registers.saved", { code: saved.code }));
      void queryClient.invalidateQueries({ queryKey: ["pos"] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const valid = branchId && warehouseId && name.trim().length >= 2 && (register || code.trim());
  return (
    <Modal
      open
      title={register ? t("sales.registers.edit", { code: register.code }) : t("sales.registers.new")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} disabled={!valid} onClick={() => { setError(null); save.mutate(); }}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Select label={t("sales.registers.branch")} value={branchId} onChange={(e) => { setBranchId(e.target.value); setWarehouseId(""); }} disabled={Boolean(register)} required>
          {(user?.branches ?? []).map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Input label={t("sales.registers.code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} disabled={Boolean(register)} required maxLength={40} />
          <Input label={t("sales.registers.name")} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        </div>
        <Select label={t("sales.common.warehouse")} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required hint={t("sales.registers.warehouseHint")}>
          <option value="">{t("sales.registers.choose")}</option>
          {(warehouses.data?.data ?? []).map((w) => (
            <option key={w.id} value={w.id}>{`${w.code} — ${w.name}`}</option>
          ))}
        </Select>
        <Select label={t("sales.registers.drawer")} value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} hint={t("sales.registers.drawerHint")}>
          <option value="">{t("sales.registers.noDrawer")}</option>
          {(drawers.data?.data ?? []).filter((d) => !d.branchId || d.branchId === branchId).map((d) => (
            <option key={d.id} value={d.id}>{`${d.code} — ${d.name}`}</option>
          ))}
        </Select>
        {register ? (
          <Select label={t("common.status")} value={status} onChange={(e) => setStatus(e.target.value as "ACTIVE" | "INACTIVE")}>
            <option value="ACTIVE">{t("status.ACTIVE")}</option>
            <option value="INACTIVE">{t("status.INACTIVE")}</option>
          </Select>
        ) : null}
        {error ? <p className="text-bad-700 text-sm" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
