import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/** La famille de cartes : une figure, une image, une section. */

export function StatCard({
  label,
  value,
  caption,
  icon,
  to,
  trend,
  tone = "default",
  chart,
}: {
  label: string;
  value: ReactNode;
  caption?: string;
  icon?: ReactNode;
  to?: string;
  trend?: { direction: "up" | "down"; value: string; good?: boolean };
  tone?: "default" | "warning" | "critical" | "success";
  chart?: ReactNode;
}) {
  const accent =
    tone === "critical" ? "bg-bad-50 text-bad-500" : tone === "warning" ? "bg-warn-50 text-warn-500" : tone === "success" ? "bg-good-50 text-good-500" : "bg-brand-50 text-brand-500";
  const ring = tone === "critical" ? "ring-1 ring-bad-100" : tone === "warning" ? "ring-1 ring-warn-100" : "";

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-ink-500 text-[11px] font-bold tracking-wider uppercase">{label}</span>
        {icon ? <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${accent}`}>{icon}</span> : null}
      </div>
      <p className="tabular text-ink-900 mt-2.5 text-[26px] leading-none font-bold">{value}</p>
      {trend || caption ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          {trend ? (
            <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${(trend.good ?? trend.direction === "up") ? "bg-good-50 text-good-700" : "bg-bad-50 text-bad-700"}`}>
              {trend.direction === "up" ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
              {trend.value}
            </span>
          ) : null}
          {caption ? <span className="text-ink-500 text-xs">{caption}</span> : null}
        </div>
      ) : null}
      {chart ? <div className="mt-3">{chart}</div> : null}
    </>
  );

  const className = `card card-interactive block p-4 ${ring}`;
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function ChartCard({ title, subtitle, actions, children, className = "" }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card flex flex-col p-5 ${className}`}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-ink-900 text-[15px] font-bold">{title}</h2>
          {subtitle ? <p className="text-ink-500 mt-0.5 text-xs">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className="flex-1">{children}</div>
    </section>
  );
}

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  bodyClassName = "",
  className = "",
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
  className?: string;
}) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      {title || actions ? (
        <header className="border-ink-100 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
          <div>
            {title ? <h2 className="text-ink-900 text-[15px] font-bold">{title}</h2> : null}
            {subtitle ? <p className="text-ink-500 mt-0.5 text-xs">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function SegmentedControl<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="bg-ink-100 inline-flex items-center gap-0.5 rounded-lg p-0.5">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-all ${active ? "bg-surface text-ink-900 shadow-xs" : "text-ink-500 hover:text-ink-800"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`skeleton block ${className}`} aria-hidden />;
}

export function StatCardSkeleton() {
  return (
    <div className="card p-4">
      <div className="flex items-start justify-between">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="size-9 rounded-lg" />
      </div>
      <Skeleton className="mt-3 h-7 w-24" />
      <Skeleton className="mt-3 h-3 w-28" />
    </div>
  );
}

export function TableSkeleton({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  return (
    <div className="card overflow-hidden">
      <div className="border-ink-100 bg-ink-50/60 flex gap-4 border-b px-4 py-3">
        {Array.from({ length: columns }).map((_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="border-ink-100 flex items-center gap-4 border-b px-4 py-3.5 last:border-b-0">
          {Array.from({ length: columns }).map((_, c) => (
            <Skeleton key={c} className={`h-3.5 flex-1 ${c === 0 ? "max-w-40" : ""}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Les initiales d'une personne sur un disque coloré, stable d'un écran à l'autre. */
export function Avatar({ name, size = "md", className = "" }: { name: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  const palette = ["bg-brand-100 text-brand-700", "bg-accent-100 text-accent-700", "bg-good-100 text-good-700", "bg-warn-100 text-warn-700", "bg-bad-100 text-bad-700"];
  let hash = 0;
  for (const character of name) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const sizes = { sm: "size-7 text-[10px]", md: "size-9 text-xs", lg: "size-14 text-base" } as const;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-bold ${palette[hash % palette.length]} ${sizes[size]} ${className}`}>
      {initials}
    </span>
  );
}

/** Un groupe de champs titré : un formulaire de seize champs en grille plate est un mur. */
export function FormSection({ title, description, columns = 2, children }: { title: string; description?: string; columns?: 1 | 2 | 3; children: ReactNode }) {
  const grid = columns === 3 ? "sm:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : "";
  return (
    <fieldset className="border-ink-200/70 rounded-xl border p-4">
      <legend className="text-ink-500 px-1.5 text-[11px] font-bold tracking-wider uppercase">{title}</legend>
      {description ? <p className="text-ink-500 mb-3 text-xs">{description}</p> : null}
      <div className={`grid gap-4 ${grid}`}>{children}</div>
    </fieldset>
  );
}

/** Une paire libellé / valeur dans une fiche. */
export function Detail({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-ink-500 text-[11px] font-bold tracking-wider uppercase">{label}</dt>
      <dd className="text-ink-900 mt-0.5 text-sm">{children ?? "—"}</dd>
    </div>
  );
}
