import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/Button";
import { Textarea } from "./ui/Field";
import { Modal } from "./ui/Modal";

/** Une valeur qui ne suit la saisie qu'après une pause. */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(handle);
  }, [value, delay]);
  return debounced;
}

export function ErrorLine({ message }: { message: string | null }) {
  return message ? <p className="text-bad-700 text-sm" role="alert">{message}</p> : null;
}

/** Une action qui exige un motif écrit (3 caractères au moins) : suspension, annulation… */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = true,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: string;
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
          <Button variant={destructive ? "danger" : "primary"} loading={loading} disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {description ? <p className="text-ink-600 text-sm">{description}</p> : null}
        <Textarea label={t("common.reason")} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required autoFocus />
        <ErrorLine message={error ?? null} />
      </div>
    </Modal>
  );
}
