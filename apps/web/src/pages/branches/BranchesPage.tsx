import { zodResolver } from "@hookform/resolvers/zod";
import { createBranchSchema, type BusinessHours, type CreateBranchInput } from "@technova/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Plus, Store, Users, Warehouse } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormSection, TableSkeleton } from "@/components/ui/Cards";
import { Checkbox, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { BusinessHoursEditor, DAYS, type Day } from "@/pages/account/OnboardingPage";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  businessHours: BusinessHours | null;
  isMain: boolean;
  status: string;
  warehouseCount: number;
  userCount: number;
  registerCount: number;
}

type HoursState = Record<Day, { open: boolean; from: string; to: string }>;

function hoursState(value: BusinessHours | null): HoursState {
  return Object.fromEntries(
    DAYS.map((d) => {
      const slot = value?.[d];
      return [d, slot ? { open: true, from: slot[0], to: slot[1] } : { open: value ? false : d !== "sun", from: "08:00", to: d === "sat" ? "13:00" : "19:00" }];
    }),
  ) as HoursState;
}

function hoursValue(state: HoursState): BusinessHours {
  return Object.fromEntries(DAYS.filter((d) => state[d].open).map((d) => [d, [state[d].from, state[d].to]])) as BusinessHours;
}

/** Résumé lisible des horaires : « lun.–ven. 08:00–19:00 · sam. 08:00–13:00 ». */
function hoursSummary(value: BusinessHours | null, t: (key: string) => string): string {
  if (!value) return "—";
  const groups: Array<{ days: Day[]; slot: string }> = [];
  for (const d of DAYS) {
    const slot = value[d] ? `${value[d]![0]}–${value[d]![1]}` : null;
    if (!slot) continue;
    const last = groups.at(-1);
    if (last && last.slot === slot && DAYS.indexOf(last.days.at(-1)!) === DAYS.indexOf(d) - 1) last.days.push(d);
    else groups.push({ days: [d], slot });
  }
  if (groups.length === 0) return t("branches.closed");
  return groups.map((g) => `${t(`branches.short.${g.days[0]}`)}${g.days.length > 1 ? `–${t(`branches.short.${g.days.at(-1)}`)}` : ""} ${g.slot}`).join(" · ");
}

/**
 * Les agences de la pharmacie. Créer une agence lui donne son dépôt, sa
 * caisse et son tiroir-caisse ; au-delà de la première, il faut la
 * fonctionnalité multi-agences et une place dans la licence.
 */
export function BranchesPage() {
  const { t } = useTranslation();
  const { can, hasFeature, user } = useAuth();
  const [editing, setEditing] = useState<Branch | "new" | null>(null);
  const branches = useQuery({ queryKey: ["branches"], queryFn: () => api<Branch[]>("/branches") });
  const limit = user?.license?.limits.maxBranches ?? null;
  const count = branches.data?.length ?? 0;
  const canAdd = can("branches.create") && (count === 0 || hasFeature("MULTI_BRANCH")) && (limit === null || count < limit);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t("branches.title")}
        subtitle={limit !== null ? t("branches.subtitleLimit", { count, limit }) : t("branches.subtitle")}
        actions={can("branches.create") ? <Button icon={<Plus className="size-4" aria-hidden />} disabled={!canAdd} onClick={() => setEditing("new")}>{t("branches.new")}</Button> : null}
      />
      {can("branches.create") && !canAdd && count > 0 ? (
        <p className="bg-warn-50 text-warn-800 ring-warn-100 rounded-lg px-4 py-2.5 text-sm ring-1">
          {hasFeature("MULTI_BRANCH") ? t("branches.limitReached") : t("branches.needsMultiBranch")} <Link to="/abonnement" className="font-semibold underline">{t("license.seeSubscription")}</Link>
        </p>
      ) : null}

      {branches.isLoading ? (
        <TableSkeleton rows={3} />
      ) : count === 0 ? (
        <div className="card"><EmptyState icon={<Store className="size-6" aria-hidden />} title={t("branches.none")} /></div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(branches.data ?? []).map((b) => (
            <button key={b.id} type="button" onClick={can("branches.update") ? () => setEditing(b) : undefined} className="card hover:ring-brand-200 flex flex-col gap-3 p-5 text-start transition hover:ring-2 disabled:cursor-default" disabled={!can("branches.update")}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-ink-400 text-xs font-bold tracking-wider">{b.code}</p>
                  <p className="text-ink-900 text-base font-bold">{b.name}</p>
                  <p className="text-ink-500 text-sm">{[b.address, b.city].filter(Boolean).join(", ") || "—"}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {b.isMain ? <Badge tone="info">{t("branches.main")}</Badge> : null}
                  <StatusBadge status={b.status} label={t(`common.statuses.${b.status}`, { defaultValue: b.status })} />
                </div>
              </div>
              <p className="text-ink-600 flex items-center gap-1.5 text-[13px]"><Clock className="size-3.5" aria-hidden />{hoursSummary(b.businessHours, t)}</p>
              <div className="text-ink-500 flex gap-4 text-xs font-medium">
                <span className="flex items-center gap-1"><Warehouse className="size-3.5" aria-hidden />{t("branches.warehouses", { count: b.warehouseCount })}</span>
                <span className="flex items-center gap-1"><Users className="size-3.5" aria-hidden />{t("branches.users", { count: b.userCount })}</span>
                <span>{t("branches.registers", { count: b.registerCount })}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {editing ? <BranchModal branch={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function BranchModal({ branch, onClose }: { branch: Branch | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const [hours, setHours] = useState<HoursState>(() => hoursState(branch?.businessHours ?? null));
  const [active, setActive] = useState(branch ? branch.status === "ACTIVE" : true);
  const { register, handleSubmit, formState } = useForm<CreateBranchInput>({
    resolver: zodResolver(createBranchSchema) as never,
    defaultValues: branch
      ? { code: branch.code, name: branch.name, address: branch.address ?? undefined, city: branch.city ?? undefined, phone: branch.phone ?? undefined, email: branch.email ?? undefined, isMain: branch.isMain }
      : { isMain: false },
  });
  const save = useMutation({
    mutationFn: (values: CreateBranchInput) => {
      const body = { ...values, businessHours: hoursValue(hours), ...(branch ? { status: active ? "ACTIVE" : "INACTIVE" } : {}) };
      return branch ? api(`/branches/${branch.id}`, { method: "PATCH", body }) : api("/branches", { method: "POST", body });
    },
    onSuccess: async () => {
      toast.success(t(branch ? "branches.saved" : "branches.created"));
      await queryClient.invalidateQueries({ queryKey: ["branches"] });
      await refreshUser();
      onClose();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });
  return (
    <Modal
      open
      size="lg"
      title={branch ? branch.name : t("branches.new")}
      description={branch ? undefined : t("branches.newHelp")}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>{t("common.save")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <FormSection title={t("branches.identity")}>
          <Input label={t("branches.code")} required {...register("code")} error={formState.errors.code?.message} />
          <Input label={t("branches.name")} required {...register("name")} error={formState.errors.name?.message} />
          <Input label={t("company.address")} {...register("address")} />
          <Input label={t("company.city")} {...register("city")} />
          <Input label={t("company.phone")} {...register("phone")} error={formState.errors.phone?.message} />
          <Input label={t("company.email")} type="email" {...register("email")} error={formState.errors.email?.message} />
          <Checkbox label={t("branches.isMain")} description={t("branches.isMainHelp")} {...register("isMain")} disabled={branch?.isMain} />
          {branch && !branch.isMain ? <Checkbox label={t("branches.active")} checked={active} onChange={(e) => setActive(e.target.checked)} /> : null}
        </FormSection>
        <BusinessHoursEditor value={hours} onChange={setHours} />
      </div>
    </Modal>
  );
}
