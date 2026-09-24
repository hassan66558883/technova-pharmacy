import { Search } from "lucide-react";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";

/** Petites briques partagées par les listes : recherche, fiche ouverte, devise, dialogue à motif. */

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative min-w-64 flex-1">
      <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
    </div>
  );
}

/** L'identifiant de la fiche ouverte, porté par `?id=` pour qu'un lien de notification l'ouvre directement. */
export function useDetailParam(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback(
    (id: string | null) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (id) next.set("id", id);
        else next.delete("id");
        return next;
      }),
    [setParams],
  );
  return [params.get("id"), set];
}

/** La devise de la pharmacie connectée. */
export function useCurrency(): string {
  const { user } = useAuth();
  return user?.tenantCurrency ?? "XAF";
}

/** Un dialogue qui exige un motif (3 caractères au moins) avant de confirmer. */
export function ReasonDialog({
  open,
  title,
  confirmLabel,
  destructive,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  if (!open) return null;
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant={destructive ? "danger" : "primary"} loading={loading} disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Textarea label={t("common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required hint={t("common.reasonHint")} />
      {error ? <div className="mt-3"><ErrorNotice message={error} /></div> : null}
    </Modal>
  );
}
