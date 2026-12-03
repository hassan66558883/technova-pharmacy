import { useId } from "react";
import { intlLocale } from "@/i18n";

/**
 * Graphiques en SVG maison : ils héritent directement des jetons de design
 * (vert TECHNOVA PHARMACY en première série), sont responsifs par viewBox, portent un
 * aria-label qui énonce les chiffres, et disent quand il n'y a rien.
 */

export interface Series {
  label: string;
  colour: string;
  points: number[];
}

export const SERIES_COLOURS = [
  "var(--color-brand-500)",
  "var(--color-accent-500)",
  "var(--color-warn-500)",
  "var(--color-brand-800)",
  "var(--color-accent-300)",
  "var(--color-bad-500)",
];

function nf(n: number): string {
  return new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 }).format(n);
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const scaled = value / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}

function EmptyFrame({ message }: { message: string }) {
  return <div className="text-ink-400 flex h-full min-h-40 items-center justify-center text-sm">{message}</div>;
}

export function Sparkline({ points, colour = "var(--color-brand-500)", className = "" }: { points: number[]; colour?: string; className?: string }) {
  const id = useId();
  if (points.length < 2) return null;
  const width = 100;
  const height = 28;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const path = points.map((value, index) => `${index * step},${height - ((value - min) / span) * (height - 4) - 2}`).join(" L ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={`h-7 w-full ${className}`} aria-hidden>
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colour} stopOpacity="0.22" />
          <stop offset="100%" stopColor={colour} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M ${path} L ${width},${height} L 0,${height} Z`} fill={`url(#spark-${id})`} />
      <path d={`M ${path}`} fill="none" stroke={colour} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function LineChart({ series, labels, emptyMessage, formatValue = nf, height = 220 }: { series: Series[]; labels: string[]; emptyMessage: string; formatValue?: (n: number) => string; height?: number }) {
  const id = useId();
  const populated = series.filter((s) => s.points.some((p) => p !== 0));
  if (populated.length === 0 || labels.length < 2) return <EmptyFrame message={emptyMessage} />;
  const width = 640;
  const padL = 56;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const max = niceMax(Math.max(...series.flatMap((s) => s.points)));
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const x = (i: number) => padL + (i / (labels.length - 1)) * innerW;
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const description = series.map((s) => `${s.label}: ${s.points.map(formatValue).join(", ")}`).join(" · ");
  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={description}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} stroke="var(--color-ink-200)" strokeDasharray={tick === 0 ? undefined : "3 4"} />
            <text x={padL - 8} y={y(tick) + 4} textAnchor="end" fontSize="10" fill="var(--color-ink-500)">
              {formatValue(tick)}
            </text>
          </g>
        ))}
        {labels.map((label, i) =>
          labels.length > 14 && i % Math.ceil(labels.length / 12) !== 0 ? null : (
            <text key={label + i} x={x(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="var(--color-ink-500)">
              {label}
            </text>
          ),
        )}
        {series.map((s, si) => {
          const d = s.points.map((p, i) => `${i === 0 ? "M" : "L"} ${x(i)},${y(p)}`).join(" ");
          return (
            <g key={s.label}>
              {si === 0 ? (
                <>
                  <defs>
                    <linearGradient id={`area-${id}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={s.colour} stopOpacity="0.18" />
                      <stop offset="100%" stopColor={s.colour} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={`${d} L ${x(s.points.length - 1)},${y(0)} L ${x(0)},${y(0)} Z`} fill={`url(#area-${id})`} />
                </>
              ) : null}
              <path d={d} fill="none" stroke={s.colour} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              {s.points.map((p, i) => (
                <circle key={i} cx={x(i)} cy={y(p)} r="3" fill="var(--color-surface)" stroke={s.colour} strokeWidth="2">
                  <title>{`${labels[i]} · ${s.label} : ${formatValue(p)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      {series.length > 1 ? <Legend series={series} /> : null}
    </div>
  );
}

export function BarChart({ series, labels, emptyMessage, formatValue = nf, height = 220, horizontal = false }: { series: Series[]; labels: string[]; emptyMessage: string; formatValue?: (n: number) => string; height?: number; horizontal?: boolean }) {
  const populated = series.filter((s) => s.points.some((p) => p !== 0));
  if (populated.length === 0 || labels.length === 0) return <EmptyFrame message={emptyMessage} />;
  const description = series.map((s) => `${s.label}: ${s.points.map(formatValue).join(", ")}`).join(" · ");
  const max = niceMax(Math.max(...series.flatMap((s) => s.points)));

  if (horizontal) {
    const rowH = 28;
    const width = 640;
    const padL = 160;
    const total = labels.length * rowH + 8;
    return (
      <svg viewBox={`0 0 ${width} ${total}`} className="h-auto w-full" role="img" aria-label={description}>
        {labels.map((label, i) => {
          const value = series[0]?.points[i] ?? 0;
          const w = ((width - padL - 70) * value) / max;
          return (
            <g key={label + i}>
              <text x={padL - 10} y={i * rowH + 18} textAnchor="end" fontSize="11" fill="var(--color-ink-700)">
                {label.length > 26 ? `${label.slice(0, 25)}…` : label}
              </text>
              <rect x={padL} y={i * rowH + 6} width={Math.max(w, 2)} height={rowH - 12} rx="4" fill={series[0]?.colour ?? SERIES_COLOURS[0]}>
                <title>{`${label} : ${formatValue(value)}`}</title>
              </rect>
              <text x={padL + w + 6} y={i * rowH + 18} fontSize="11" fill="var(--color-ink-700)" className="tabular">
                {formatValue(value)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  const width = 640;
  const padL = 56;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const groupW = innerW / labels.length;
  const barW = Math.min(28, (groupW * 0.7) / series.length);
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={description}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} stroke="var(--color-ink-200)" strokeDasharray={tick === 0 ? undefined : "3 4"} />
            <text x={padL - 8} y={y(tick) + 4} textAnchor="end" fontSize="10" fill="var(--color-ink-500)">
              {formatValue(tick)}
            </text>
          </g>
        ))}
        {labels.map((label, i) => (
          <g key={label + i}>
            {series.map((s, si) => {
              const value = s.points[i] ?? 0;
              const xPos = padL + i * groupW + groupW / 2 - (series.length * barW) / 2 + si * barW;
              return (
                <rect key={s.label} x={xPos} y={y(value)} width={barW - 2} height={Math.max(0, y(0) - y(value))} rx="3" fill={s.colour}>
                  <title>{`${label} · ${s.label} : ${formatValue(value)}`}</title>
                </rect>
              );
            })}
            {labels.length > 16 && i % Math.ceil(labels.length / 12) !== 0 ? null : (
              <text x={padL + i * groupW + groupW / 2} y={height - 8} textAnchor="middle" fontSize="10" fill="var(--color-ink-500)">
                {label}
              </text>
            )}
          </g>
        ))}
      </svg>
      {series.length > 1 ? <Legend series={series} /> : null}
    </div>
  );
}

export function DonutChart({ slices, emptyMessage, formatValue = nf, centre }: { slices: Array<{ label: string; value: number; colour?: string }>; emptyMessage: string; formatValue?: (n: number) => string; centre?: string }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return <EmptyFrame message={emptyMessage} />;
  const r = 42;
  const c = 2 * Math.PI * r;
  // Décalage de chaque part = somme des longueurs qui la précèdent, calculé avant le rendu.
  const lengths = slices.map((s) => (s.value / total) * c);
  const offsets = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const description = slices.map((s) => `${s.label}: ${formatValue(s.value)}`).join(" · ");
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 120 120" className="size-40 shrink-0" role="img" aria-label={description}>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-ink-100)" strokeWidth="16" />
        {slices.map((s, i) => {
          const len = lengths[i]!;
          const offset = offsets[i]!;
          return (
            <circle key={s.label} cx="60" cy="60" r={r} fill="none" stroke={s.colour ?? SERIES_COLOURS[i % SERIES_COLOURS.length]} strokeWidth="16" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)">
              <title>{`${s.label} : ${formatValue(s.value)}`}</title>
            </circle>
          );
        })}
        {centre ? (
          <text x="60" y="64" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--color-ink-900)">
            {centre}
          </text>
        ) : null}
      </svg>
      <ul className="flex flex-col gap-1.5 text-sm">
        {slices.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: s.colour ?? SERIES_COLOURS[i % SERIES_COLOURS.length] }} aria-hidden />
            <span className="text-ink-700">{s.label}</span>
            <span className="tabular text-ink-900 ms-auto font-semibold">{formatValue(s.value)}</span>
            <span className="tabular text-ink-400 text-xs">{Math.round((s.value / total) * 100)} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-600">
      {series.map((s) => (
        <li key={s.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: s.colour }} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}
