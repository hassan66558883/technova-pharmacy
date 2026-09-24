import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** Statut dit deux fois : la couleur porte le ton, le mot porte le sens. */

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "progress";

const TONES: Record<Tone, string> = {
  neutral: "bg-ink-100 text-ink-700 ring-ink-200",
  success: "bg-good-50 text-good-700 ring-good-100",
  warning: "bg-warn-50 text-warn-700 ring-warn-100",
  danger: "bg-bad-50 text-bad-700 ring-bad-100",
  info: "bg-brand-50 text-brand-700 ring-brand-100",
  progress: "bg-accent-100/60 text-accent-700 ring-accent-100",
};

const DOTS: Record<Tone, string> = {
  neutral: "bg-ink-400",
  success: "bg-good-500",
  warning: "bg-warn-500",
  danger: "bg-bad-500",
  info: "bg-brand-500",
  progress: "bg-accent-500",
};

export function Badge({ tone = "neutral", dot = false, children, className = "" }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap ${TONES[tone]} ${className}`}>
      {dot ? <span className={`size-1.5 shrink-0 rounded-full ${DOTS[tone]}`} aria-hidden /> : null}
      {children}
    </span>
  );
}

const SUCCESS = new Set(["ACTIVE", "COMPLETED", "PAID", "VERIFIED", "RELEASED", "APPROVED", "DELIVERED", "RECEIVED", "CONFIRMED", "POSTED", "VALID", "ACCEPTED", "CLEARED", "CLOSED_OK", "SELECTED", "APPLIED", "DONE", "QUALIFIED"]);
const DANGER = new Set(["LOCKED", "CANCELLED", "REJECTED", "EXPIRED", "BLOCKED", "RECALLED", "DESTROYED", "FAILED", "OVERDUE", "REVOKED", "SUSPENDED", "LOST", "critical"]);
const NEUTRAL = new Set(["INACTIVE", "DRAFT", "CLOSED", "REVERSED", "ARCHIVED"]);
const PROGRESS = new Set(["IN_PROGRESS", "PICKING", "IN_TRANSIT", "SHIPPED", "PROCESSING", "SUBMITTED", "SENT", "ORDERED", "QUALITY_CONTROL", "AT_PORT", "CUSTOMS", "RUNNING", "READY", "RESERVED", "PARTIALLY_RECEIVED", "PARTIALLY_DELIVERED", "PARTIALLY_PAID", "INVOICED", "CONVERTED", "OPEN", "CONTACTED"]);

export function toneForStatus(status: string): Tone {
  if (SUCCESS.has(status)) return "success";
  if (DANGER.has(status)) return "danger";
  if (NEUTRAL.has(status)) return "neutral";
  if (PROGRESS.has(status)) return "progress";
  return "warning";
}

/** Le statut, traduit via `status.<CODE>` et coloré depuis la même table partout. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={toneForStatus(status)} dot>
      {label ?? t(`status.${status}`, { defaultValue: status })}
    </Badge>
  );
}
