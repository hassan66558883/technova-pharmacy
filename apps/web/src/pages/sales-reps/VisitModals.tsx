import { zodResolver } from "@hookform/resolvers/zod";
import { VISIT_PURPOSES } from "@medpharma/shared";
import { Locate } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { localDate, useCustomerOptions, useProspectOptions, useSalesTeam, type VisitRow } from "./types";

/** Les modales partagées par « Mon espace » et la liste des visites. */

const FormError = ({ message }: { message: string | null }) =>
  message ? (
    <p className="rounded-md border border-bad-100 bg-bad-50 px-3 py-2 text-sm text-bad-700" role="alert">
      {message}
    </p>
  ) : null;

// --- Planifier ------------------------------------------------------------------

const planSchema = z.object({
  targetKind: z.enum(["customer", "prospect"]),
  customerId: z.string(),
  prospectId: z.string(),
  salesRepId: z.string(),
  plannedAt: z.string().min(1),
  purpose: z.enum(VISIT_PURPOSES),
  notes: z.string().trim().max(2000),
});
type PlanValues = z.infer<typeof planSchema>;

function defaultPlannedAt(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return `${localDate(d)}T${String(d.getHours()).padStart(2, "0")}:00`;
}

export function PlanVisitModal({ open, onClose, onSaved, preset }: { open: boolean; onClose: () => void; onSaved: (visit: VisitRow) => void; preset?: { customerId?: string; prospectId?: string } }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const customers = useCustomerOptions();
  const prospects = useProspectOptions();
  const team = useSalesTeam();
  const manage = can("sales_reps.manage");

  const form = useForm<PlanValues>({
    resolver: zodResolver(planSchema),
    defaultValues: { targetKind: preset?.prospectId ? "prospect" : "customer", customerId: preset?.customerId ?? "", prospectId: preset?.prospectId ?? "", salesRepId: "", plannedAt: defaultPlannedAt(), purpose: "FOLLOW_UP", notes: "" },
  });
  useEffect(() => {
    if (open) {
      form.reset({ targetKind: preset?.prospectId ? "prospect" : "customer", customerId: preset?.customerId ?? "", prospectId: preset?.prospectId ?? "", salesRepId: "", plannedAt: defaultPlannedAt(), purpose: "FOLLOW_UP", notes: "" });
      setFormError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const kind = form.watch("targetKind");

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const targetId = kind === "customer" ? values.customerId : values.prospectId;
    if (!targetId) {
      form.setError(kind === "customer" ? "customerId" : "prospectId", { message: t("common.required") });
      return;
    }
    try {
      const visit = await api<VisitRow>("/commerciaux/visites", {
        method: "POST",
        body: {
          customerId: kind === "customer" ? values.customerId : null,
          prospectId: kind === "prospect" ? values.prospectId : null,
          salesRepId: manage && values.salesRepId ? values.salesRepId : undefined,
          plannedAt: new Date(values.plannedAt).toISOString(),
          purpose: values.purpose,
          notes: values.notes || null,
        },
      });
      toast.success(t("salesReps.visits.planned"));
      onSaved(visit);
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const errors = form.formState.errors;
  return (
    <Modal
      open={open}
      title={t("salesReps.visits.plan")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="plan-visit-form" loading={form.formState.isSubmitting}>
            {t("salesReps.visits.planAction")}
          </Button>
        </>
      }
    >
      <form id="plan-visit-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={formError} />
        <Select label={t("salesReps.visits.targetKind")} {...form.register("targetKind")}>
          <option value="customer">{t("salesReps.visits.customer")}</option>
          <option value="prospect">{t("salesReps.visits.prospect")}</option>
        </Select>
        {kind === "customer" ? (
          <Select label={t("salesReps.visits.customer")} required error={errors.customerId?.message} {...form.register("customerId")}>
            <option value="">—</option>
            {(customers.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.city ? ` · ${c.city}` : ""}
              </option>
            ))}
          </Select>
        ) : (
          <Select label={t("salesReps.visits.prospect")} required error={errors.prospectId?.message} {...form.register("prospectId")}>
            <option value="">—</option>
            {(prospects.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.city ? ` · ${p.city}` : ""}
              </option>
            ))}
          </Select>
        )}
        {manage && team.data ? (
          <Select label={t("salesReps.salesRep")} hint={t("salesReps.visits.salesRepHint")} {...form.register("salesRepId")}>
            <option value="">{t("salesReps.me")}</option>
            {team.data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        ) : null}
        <Input type="datetime-local" label={t("salesReps.visits.plannedAt")} required error={errors.plannedAt ? t("common.required") : undefined} {...form.register("plannedAt")} />
        <Select label={t("salesReps.visits.purpose")} {...form.register("purpose")}>
          {VISIT_PURPOSES.map((p) => (
            <option key={p} value={p}>
              {t(`salesReps.purposes.${p}`)}
            </option>
          ))}
        </Select>
        <Textarea label={t("salesReps.notes")} {...form.register("notes")} />
      </form>
    </Modal>
  );
}

// --- Terminer -------------------------------------------------------------------

const completeSchema = z.object({
  outcome: z.string().trim().min(1).max(500),
  notes: z.string().trim().max(2000),
  nextVisitAt: z.string(),
});
type CompleteValues = z.infer<typeof completeSchema>;

type GeoState = { kind: "idle" } | { kind: "locating" } | { kind: "found"; latitude: number; longitude: number; accuracy: number } | { kind: "denied" } | { kind: "unavailable" };

/**
 * Terminer une visite, sur le terrain : résultat, notes, prochaine visite, et
 * la position du terminal si le navigateur la donne (§10). Boutons larges,
 * champs empilés : cette modale se remplit au comptoir d'une pharmacie.
 */
export function CompleteVisitModal({ visit, onClose, onSaved }: { visit: VisitRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const [geo, setGeo] = useState<GeoState>({ kind: "idle" });
  const form = useForm<CompleteValues>({ resolver: zodResolver(completeSchema), defaultValues: { outcome: "", notes: "", nextVisitAt: "" } });

  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeo({ kind: "unavailable" });
      return;
    }
    setGeo({ kind: "locating" });
    navigator.geolocation.getCurrentPosition(
      (position) => setGeo({ kind: "found", latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy }),
      (error) => setGeo({ kind: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  useEffect(() => {
    if (visit) {
      form.reset({ outcome: "", notes: visit.notes ?? "", nextVisitAt: "" });
      setFormError(null);
      setGeo({ kind: "idle" });
      locate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit?.id]);

  const onSubmit = form.handleSubmit(async (values) => {
    if (!visit) return;
    setFormError(null);
    try {
      await api(`/commerciaux/visites/${visit.id}/terminer`, {
        method: "POST",
        body: {
          outcome: values.outcome,
          notes: values.notes || null,
          nextVisitAt: values.nextVisitAt || null,
          latitude: geo.kind === "found" ? Number(geo.latitude.toFixed(6)) : null,
          longitude: geo.kind === "found" ? Number(geo.longitude.toFixed(6)) : null,
        },
      });
      toast.success(t("salesReps.visits.completed"));
      onSaved();
    } catch (error) {
      setFormError(apiErrorMessage(error, t));
    }
  });

  const target = visit?.customer?.name ?? visit?.prospect?.name ?? "";
  return (
    <Modal
      open={Boolean(visit)}
      title={t("salesReps.visits.complete")}
      description={visit ? `${visit.number} · ${target}` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" className="h-12 flex-1 sm:h-10 sm:flex-none" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="complete-visit-form" className="h-12 flex-1 sm:h-10 sm:flex-none" loading={form.formState.isSubmitting}>
            {t("salesReps.visits.completeAction")}
          </Button>
        </>
      }
    >
      <form id="complete-visit-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={formError} />
        <Textarea label={t("salesReps.visits.outcome")} required rows={2} placeholder={t("salesReps.visits.outcomePlaceholder")} error={form.formState.errors.outcome ? t("common.required") : undefined} className="text-base" {...form.register("outcome")} />
        <Textarea label={t("salesReps.notes")} rows={3} className="text-base" {...form.register("notes")} />
        <Input type="date" label={t("salesReps.visits.nextVisitAt")} hint={t("salesReps.visits.nextVisitHint")} min={localDate()} className="text-base" {...form.register("nextVisitAt")} />
        <div className="border-ink-200/70 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div className="text-sm">
            <p className="text-ink-800 font-medium">{t("salesReps.visits.position")}</p>
            <p className="text-ink-500 text-xs">
              {geo.kind === "found"
                ? t("salesReps.visits.positionFound", { lat: geo.latitude.toFixed(5), lng: geo.longitude.toFixed(5), accuracy: Math.round(geo.accuracy) })
                : geo.kind === "locating"
                  ? t("salesReps.visits.positionLocating")
                  : geo.kind === "denied"
                    ? t("salesReps.visits.positionDenied")
                    : geo.kind === "unavailable"
                      ? t("salesReps.visits.positionUnavailable")
                      : t("salesReps.visits.positionIdle")}
            </p>
          </div>
          <Button type="button" variant="secondary" size="sm" icon={<Locate className="size-4" aria-hidden />} loading={geo.kind === "locating"} onClick={locate}>
            {t("salesReps.visits.locate")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- Annuler --------------------------------------------------------------------

export function CancelVisitDialog({ visit, onClose, onSaved }: { visit: VisitRow | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => setReason(""), [visit?.id]);
  const confirm = async () => {
    if (!visit) return;
    setLoading(true);
    try {
      await api(`/commerciaux/visites/${visit.id}/annuler`, { method: "POST", body: { reason: reason || undefined } });
      toast.success(t("salesReps.visits.cancelled"));
      onSaved();
    } catch (error) {
      toast.error(apiErrorMessage(error, t));
    } finally {
      setLoading(false);
    }
  };
  return (
    <ConfirmDialog open={Boolean(visit)} title={t("salesReps.visits.cancel")} message={t("salesReps.visits.cancelConfirm", { number: visit?.number ?? "" })} destructive loading={loading} onCancel={onClose} onConfirm={() => void confirm()}>
      <Input label={t("salesReps.visits.cancelReason")} value={reason} onChange={(e) => setReason(e.target.value)} />
    </ConfirmDialog>
  );
}
