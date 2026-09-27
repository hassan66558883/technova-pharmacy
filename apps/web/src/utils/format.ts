import { CURRENCY_DECIMALS } from "@technova/shared";
import { currentLanguage, intlLocale } from "@/i18n";

/** Formats d'affichage dans la langue courante. Jamais réinjectés dans un calcul. */

export function formatDate(value: string | Date | null | undefined, options: Intl.DateTimeFormatOptions = {}): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(intlLocale(), { day: "2-digit", month: "2-digit", year: "numeric", ...options }).format(date);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  return formatDate(value, { hour: "2-digit", minute: "2-digit" });
}

export function formatNumber(value: string | number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
}

export function formatQuantity(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 3 }).format(n);
}

/** Le libellé d'une devise : le franc CFA d'Afrique centrale s'affiche « FCFA », jamais « XAF ». */
export function currencyLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return code === "XAF" ? "FCFA" : code;
}

export function formatMoney(value: string | number | null | undefined, currency = "XAF"): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const decimals = CURRENCY_DECIMALS[currency] ?? 2;
  const formatted = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
  const symbol = currencyLabel(currency);
  // En arabe, un isolat bidi (FSI…PDI) garde « 53,825 FCFA » d'un seul tenant
  // au milieu d'une phrase lue de droite à gauche.
  return currentLanguage() === "ar" ? `\u2068${formatted} ${symbol}\u2069` : `${formatted} ${symbol}`;
}

export function formatPercent(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return `${formatNumber(value, 2)} %`;
}

/** Une taille en octets, dans l'unité et la langue d'affichage : « 16,6 Mo », « 16.6 ميغابايت ». */
export function formatBytes(bytes: number | string | null | undefined): string {
  if (bytes === null || bytes === undefined || bytes === "") return "—";
  const n = Number(bytes);
  if (!Number.isFinite(n)) return "—";
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = n;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return new Intl.NumberFormat(intlLocale(), { style: "unit", unit: units[index], unitDisplay: "short", maximumFractionDigits: index === 0 ? 0 : 1 }).format(value);
}

/** "il y a 3 h", dans la langue courante. */
export function formatRelative(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  const diff = (date.getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return formatDate(date);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
