import { APPROVAL_ENTITY_TYPES, ROLE_CODES } from "@medpharma/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input, Select, Textarea, Toggle } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, Pagination, TableShell, Td, Th, Toolbar, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useListQuery } from "@/hooks/useListQuery";
import { api, apiList } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney } from "@/utils/format";
import { SearchBox } from "@/pages/stock/shared";
import type { ApprovalStep, ApprovalWorkflowRow } from "./types";

/** Configuration des chaînes d'approbation (§29) — réservée à `approvals.manage`. */
export function WorkflowsPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useListQuery();
  const [editing, setEditing] = useState<ApprovalWorkflowRow | "new" | null>(null);
  const [toDelete, setToDelete] = useState<ApprovalWorkflowRow | null>(null);
  const currency = user?.companyCurrency ?? "XAF";

  const workflows = useQuery({
    queryKey: ["approvals", "workflows", list.page, list.pageSize, list.q, list.filters],
    queryFn: () => apiList<ApprovalWorkflowRow>("/approbations/workflows", { query: { page: list.page, pageSize: list.pageSize, q: list.q, entityType: list.filters.entityType } }),
  });
  const rows = workflows.data?.data ?? [];

  const remove = useMutation({
    mutationFn: (id: string) => api(`/approbations/workflows/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("approvals.workflows.deleted"));
      setToDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  return (
    <>
      <PageHeader
        title={t("approvals.workflows.title")}
        subtitle={t("approvals.workflows.subtitle")}
        actions={can("approvals.manage") ? <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>{t("approvals.workflows.new")}</Button> : null}
      />
      <Toolbar>
        <SearchBox value={list.search} onChange={list.setSearch} placeholder={t("approvals.workflows.searchPlaceholder")} />
        <Select label={t("approvals.workflows.entityType")} value={list.filters.entityType ?? ""} onChange={(e) => list.setFilter("entityType", e.target.value)} wrapperClassName="w-60">
          <option value="">{t("common.all")}</option>
          {APPROVAL_ENTITY_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`approvals.entityTypes.${type}`)}
            </option>
          ))}
        </Select>
      </Toolbar>

      {workflows.isLoading ? (
        <TableSkeleton columns={6} />
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState title={t("approvals.workflows.empty")} description={t("approvals.workflows.emptyHint")} />
        </div>
      ) : (
        <TableShell minWidth="64rem">
          <thead>
            <tr>
              <Th>{t("approvals.workflows.code")}</Th>
              <Th>{t("approvals.workflows.entityType")}</Th>
              <Th>{t("approvals.workflows.steps")}</Th>
              <Th align="end">{t("approvals.workflows.threshold")}</Th>
              <Th align="end">{t("approvals.workflows.requests")}</Th>
              <Th>{t("common.status")}</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.id} onClick={() => can("approvals.manage") && setEditing(row)}>
                <Td>
                  <p className="text-ink-900 font-semibold">{row.name}</p>
                  <p className="text-ink-500 text-xs">{row.code}</p>
                </Td>
                <Td>{t(`approvals.entityTypes.${row.entityType}`)}</Td>
                <Td className="text-xs">
                  <ol className="flex flex-wrap gap-1">
                    {row.steps.map((step) => (
                      <li key={step.id}>
                        <Badge tone="info">
                          {step.stepOrder}. {step.name}
                        </Badge>
                      </li>
                    ))}
                  </ol>
                </Td>
                <Td align="end" className="tabular">{row.thresholdAmount ? formatMoney(row.thresholdAmount, currency) : "—"}</Td>
                <Td align="end" className="tabular">{row.requestCount}</Td>
                <Td>
                  <Badge tone={row.isActive ? "success" : "neutral"} dot>
                    {row.isActive ? t("status.ACTIVE") : t("status.INACTIVE")}
                  </Badge>
                </Td>
                <Td align="end">
                  {can("approvals.manage") ? (
                    <IconButton
                      label={t("approvals.workflows.delete")}
                      variant="danger"
                      icon={<Trash2 className="size-4" aria-hidden />}
                      onClick={(event) => {
                        event.stopPropagation();
                        setToDelete(row);
                      }}
                    />
                  ) : null}
                </Td>
              </Tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {workflows.data ? <Pagination {...workflows.data.meta} onPageChange={list.setPage} /> : null}

      {editing ? (
        <WorkflowModal
          workflow={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void queryClient.invalidateQueries({ queryKey: ["approvals"] });
          }}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={t("approvals.workflows.delete")}
        message={t("approvals.workflows.deleteConfirm", { name: toDelete?.name ?? "" })}
        destructive
        loading={remove.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}

interface StepDraft {
  key: number;
  stepOrder: number;
  name: string;
  roleCode: string;
  permissionKey: string;
  minAmount: string;
}

let stepKey = 1;

function toDraft(step: ApprovalStep): StepDraft {
  return { key: stepKey++, stepOrder: step.stepOrder, name: step.name, roleCode: step.roleCode ?? "", permissionKey: step.permissionKey ?? "", minAmount: step.minAmount ?? "" };
}

function WorkflowModal({ workflow, onClose, onSaved }: { workflow: ApprovalWorkflowRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [code, setCode] = useState(workflow?.code ?? "");
  const [name, setName] = useState(workflow?.name ?? "");
  const [entityType, setEntityType] = useState(workflow?.entityType ?? APPROVAL_ENTITY_TYPES[0]);
  const [threshold, setThreshold] = useState(workflow?.thresholdAmount ?? "");
  const [isActive, setIsActive] = useState(workflow?.isActive ?? true);
  const [description, setDescription] = useState(workflow?.description ?? "");
  const [steps, setSteps] = useState<StepDraft[]>(
    workflow ? workflow.steps.map(toDraft) : [{ key: stepKey++, stepOrder: 1, name: "", roleCode: "", permissionKey: "", minAmount: "" }],
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: code.trim(),
        name: name.trim(),
        entityType,
        thresholdAmount: threshold.trim() || null,
        isActive,
        description: description.trim() || null,
        steps: steps.map((step) => ({
          stepOrder: step.stepOrder,
          name: step.name.trim(),
          roleCode: step.roleCode || null,
          permissionKey: step.permissionKey.trim() || null,
          minAmount: step.minAmount.trim() || null,
        })),
      };
      return workflow ? api(`/approbations/workflows/${workflow.id}`, { method: "PATCH", body }) : api("/approbations/workflows", { method: "POST", body });
    },
    onSuccess: () => {
      toast.success(workflow ? t("approvals.workflows.updated") : t("approvals.workflows.saved"));
      onSaved();
    },
    onError: (caught) => setError(apiErrorMessage(caught, t)),
  });

  const patch = (key: number, changes: Partial<StepDraft>) => setSteps(steps.map((step) => (step.key === key ? { ...step, ...changes } : step)));
  const valid = code.trim().length > 0 && name.trim().length > 1 && steps.length > 0 && steps.every((step) => step.name.trim().length > 1 && (step.roleCode || step.permissionKey.trim()));

  return (
    <Modal
      open
      title={workflow ? t("approvals.workflows.edit") : t("approvals.workflows.new")}
      onClose={onClose}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 p-5">
        {error ? (
          <p className="border-bad-100 bg-bad-50 text-bad-700 rounded-md border px-3 py-2 text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t("approvals.workflows.code")} required value={code} onChange={(e) => setCode(e.target.value)} />
          <Input label={t("approvals.workflows.name")} required value={name} onChange={(e) => setName(e.target.value)} />
          <Select label={t("approvals.workflows.entityType")} required value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            {APPROVAL_ENTITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`approvals.entityTypes.${type}`)}
              </option>
            ))}
          </Select>
          <Input
            label={t("approvals.workflows.threshold")}
            hint={t("approvals.workflows.thresholdHint")}
            inputMode="decimal"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
          <Textarea label={t("approvals.workflows.description")} rows={2} wrapperClassName="sm:col-span-2" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Toggle checked={isActive} onChange={setIsActive} label={t("approvals.workflows.active")} />
        </div>

        <section>
          <header className="mb-2 flex items-center justify-between">
            <h3 className="text-ink-500 text-[11px] font-bold tracking-wider uppercase">{t("approvals.workflows.steps")}</h3>
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus className="size-4" aria-hidden />}
              onClick={() => setSteps([...steps, { key: stepKey++, stepOrder: steps.length + 1, name: "", roleCode: "", permissionKey: "", minAmount: "" }])}
            >
              {t("approvals.workflows.addStep")}
            </Button>
          </header>
          <div className="flex flex-col gap-3">
            {steps.map((step) => (
              <div key={step.key} className="border-ink-100 grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-12">
                <Input
                  label={t("approvals.workflows.stepOrder")}
                  type="number"
                  min="1"
                  wrapperClassName="sm:col-span-2"
                  value={String(step.stepOrder)}
                  onChange={(e) => patch(step.key, { stepOrder: Number(e.target.value) || 1 })}
                />
                <Input label={t("approvals.workflows.stepName")} required wrapperClassName="sm:col-span-4" value={step.name} onChange={(e) => patch(step.key, { name: e.target.value })} />
                <Select label={t("approvals.workflows.role")} wrapperClassName="sm:col-span-3" value={step.roleCode} onChange={(e) => patch(step.key, { roleCode: e.target.value })}>
                  <option value="">{t("approvals.workflows.anyRole")}</option>
                  {ROLE_CODES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </Select>
                <Input
                  label={t("approvals.workflows.minAmount")}
                  inputMode="decimal"
                  wrapperClassName="sm:col-span-2"
                  value={step.minAmount}
                  onChange={(e) => patch(step.key, { minAmount: e.target.value })}
                />
                <div className="sm:col-span-1 sm:pb-1">
                  <IconButton
                    label={t("common.delete")}
                    variant="danger"
                    icon={<Trash2 className="size-4" aria-hidden />}
                    disabled={steps.length === 1}
                    onClick={() => setSteps(steps.filter((other) => other.key !== step.key))}
                  />
                </div>
                <Input
                  label={t("approvals.workflows.permission")}
                  wrapperClassName="sm:col-span-6"
                  placeholder="purchase_orders.approve"
                  value={step.permissionKey}
                  onChange={(e) => patch(step.key, { permissionKey: e.target.value })}
                />
              </div>
            ))}
            <p className="text-ink-500 text-xs">{t("approvals.workflows.noApprover")}</p>
          </div>
        </section>
      </div>
    </Modal>
  );
}
