import { ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./Button";

/** Tableaux : une liste d'enregistrements, pas un vidage de base. */

const ALIGN = { start: "text-start", end: "text-end", center: "text-center" } as const;
type Align = keyof typeof ALIGN;

export function TableShell({ children, minWidth = "40rem" }: { children: ReactNode; minWidth?: string }) {
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" style={{ minWidth }}>
          {children}
        </table>
      </div>
    </div>
  );
}

export function Th({ children, align = "start", className = "" }: { children?: ReactNode; align?: Align; className?: string }) {
  return (
    <th scope="col" className={`border-ink-200 bg-ink-100/80 text-ink-700 sticky top-0 z-10 border-b px-4 py-2.5 text-[11px] font-bold tracking-wider whitespace-nowrap uppercase backdrop-blur ${ALIGN[align]} ${className}`}>
      {children}
    </th>
  );
}

export function Td({ children, align = "start", className = "" }: { children?: ReactNode; align?: Align; className?: string }) {
  return <td className={`border-ink-100 text-ink-700 border-b px-4 py-3 align-middle ${ALIGN[align]} ${className}`}>{children}</td>;
}

export function Tr({ children, onClick, className = "" }: { children: ReactNode; onClick?: () => void; className?: string }) {
  return (
    <tr onClick={onClick} className={`hover:bg-brand-50/40 transition-colors last:[&>td]:border-b-0 ${onClick ? "cursor-pointer" : ""} ${className}`}>
      {children}
    </tr>
  );
}

export function EmptyState({ title, description, icon, action }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="bg-brand-50 text-brand-400 ring-brand-100/70 grid size-14 place-items-center rounded-full ring-8">{icon ?? <Inbox className="size-6" aria-hidden />}</span>
      <p className="text-ink-800 mt-1 font-semibold">{title}</p>
      {description ? <p className="text-ink-500 max-w-sm text-sm">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, pageSize, total, totalPages, onPageChange }: PaginationProps) {
  const { t } = useTranslation();
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="border-ink-100 text-ink-600 flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
      <p className="tabular">
        <span className="text-ink-800 font-semibold">
          {first}–{last}
        </span>{" "}
        {t("common.of")} <span className="text-ink-800 font-semibold">{total}</span>
      </p>
      <div className="flex items-center gap-1.5">
        <IconButton variant="secondary" label={t("common.previous")} disabled={page <= 1} onClick={() => onPageChange(page - 1)} icon={<ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />} />
        <span className="tabular text-ink-600 px-2 text-[13px]">
          {page} / {totalPages}
        </span>
        <IconButton variant="secondary" label={t("common.next")} disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} icon={<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />} />
      </div>
    </div>
  );
}

/** La barre au-dessus d'une liste : recherche et filtres. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-end gap-3">{children}</div>;
}
