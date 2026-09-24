/**
 * Arithmétique monétaire exacte.
 *
 * Les montants circulent sous forme de chaînes décimales ("12500.00") et sont
 * stockés en `numeric(16,2)`. Chaque calcul ici tourne sur des bigint en unités
 * mineures : aucune valeur intermédiaire n'est jamais un flottant. L'arrondi est
 * « à la moitié supérieure », ce qu'un caissier et un auditeur attendent tous deux.
 *
 * Les quantités peuvent être fractionnaires : elles sont traitées à l'échelle 3.
 */

export const MONEY_SCALE = 2;
export const QUANTITY_SCALE = 3;
/** Les taux de change gardent 6 décimales pour ne pas déformer un montant en CNY. */
export const RATE_SCALE = 6;

const MONEY_FACTOR = 100n;
const QUANTITY_FACTOR = 1000n;
const RATE_FACTOR = 1_000_000n;

export type MoneyInput = string | number | bigint;

const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

function parseToMinor(value: MoneyInput, factor: bigint, scale: number): bigint {
  if (typeof value === "bigint") return value * factor;

  const raw = typeof value === "number" ? numberToString(value) : value.trim();
  if (raw === "") return 0n;
  if (!DECIMAL_RE.test(raw)) {
    throw new TypeError(`Valeur décimale invalide : ${JSON.stringify(value)}`);
  }

  const negative = raw.startsWith("-");
  const [whole = "0", fraction = ""] = raw.replace("-", "").split(".");
  const kept = fraction.slice(0, scale).padEnd(scale, "0");
  const dropped = fraction.slice(scale);
  let minor = BigInt(whole) * factor + BigInt(kept === "" ? "0" : kept);
  if (dropped !== "" && Number(dropped[0]) >= 5) minor += 1n;
  return negative ? -minor : minor;
}

function numberToString(value: number): string {
  if (!Number.isFinite(value)) throw new TypeError(`Nombre non fini : ${value}`);
  return value.toFixed(8);
}

function formatMinor(minor: bigint, factor: bigint, scale: number): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / factor;
  const fraction = (abs % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${whole}${scale > 0 ? `.${fraction}` : ""}`;
}

export const toMinor = (value: MoneyInput): bigint => parseToMinor(value, MONEY_FACTOR, MONEY_SCALE);
export const fromMinor = (minor: bigint): string => formatMinor(minor, MONEY_FACTOR, MONEY_SCALE);

const toQuantityMinor = (value: MoneyInput): bigint =>
  parseToMinor(value, QUANTITY_FACTOR, QUANTITY_SCALE);
const toRateMinor = (value: MoneyInput): bigint => parseToMinor(value, RATE_FACTOR, RATE_SCALE);

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const a = numerator < 0n ? -numerator : numerator;
  const b = denominator < 0n ? -denominator : denominator;
  const quotient = a / b;
  const remainder = a % b;
  const rounded = remainder * 2n >= b ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

export const money = {
  zero: "0.00",

  add(...values: MoneyInput[]): string {
    return fromMinor(values.reduce<bigint>((sum, v) => sum + toMinor(v), 0n));
  },

  subtract(a: MoneyInput, b: MoneyInput): string {
    return fromMinor(toMinor(a) - toMinor(b));
  },

  /** Total de ligne : prix unitaire × quantité (fractionnaire possible). */
  multiply(unitPrice: MoneyInput, quantity: MoneyInput): string {
    return fromMinor(divRoundHalfUp(toMinor(unitPrice) * toQuantityMinor(quantity), QUANTITY_FACTOR));
  },

  /** `rate` est un pourcentage : percentage("1000.00", "19.25") === "192.50". */
  percentage(amount: MoneyInput, rate: MoneyInput): string {
    const rateMinor = toMinor(rate);
    return fromMinor(divRoundHalfUp(toMinor(amount) * rateMinor, MONEY_FACTOR * 100n));
  },

  /** Conversion de devise avec un taux à 6 décimales : convert("100.00", "655.957") en XAF. */
  convert(amount: MoneyInput, rate: MoneyInput): string {
    return fromMinor(divRoundHalfUp(toMinor(amount) * toRateMinor(rate), RATE_FACTOR));
  },

  /** Division exacte d'un montant par un diviseur décimal (répartition de frais). */
  divide(amount: MoneyInput, divisor: MoneyInput): string {
    const d = toQuantityMinor(divisor);
    if (d === 0n) throw new RangeError("Division par zéro");
    return fromMinor(divRoundHalfUp(toMinor(amount) * QUANTITY_FACTOR, d));
  },

  sum(values: MoneyInput[]): string {
    return money.add(...values);
  },

  negate(value: MoneyInput): string {
    return fromMinor(-toMinor(value));
  },

  abs(value: MoneyInput): string {
    const m = toMinor(value);
    return fromMinor(m < 0n ? -m : m);
  },

  compare(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
    const diff = toMinor(a) - toMinor(b);
    return diff === 0n ? 0 : diff > 0n ? 1 : -1;
  },

  equals: (a: MoneyInput, b: MoneyInput): boolean => toMinor(a) === toMinor(b),
  greaterThan: (a: MoneyInput, b: MoneyInput): boolean => toMinor(a) > toMinor(b),
  lessThan: (a: MoneyInput, b: MoneyInput): boolean => toMinor(a) < toMinor(b),
  isZero: (a: MoneyInput): boolean => toMinor(a) === 0n,
  isNegative: (a: MoneyInput): boolean => toMinor(a) < 0n,
  isPositive: (a: MoneyInput): boolean => toMinor(a) > 0n,

  max(a: MoneyInput, b: MoneyInput): string {
    return fromMinor(toMinor(a) >= toMinor(b) ? toMinor(a) : toMinor(b));
  },

  min(a: MoneyInput, b: MoneyInput): string {
    return fromMinor(toMinor(a) <= toMinor(b) ? toMinor(a) : toMinor(b));
  },

  /** Normalise toute entrée acceptée vers la forme canonique "0.00". */
  normalize(value: MoneyInput): string {
    return fromMinor(toMinor(value));
  },

  /**
   * Répartit un montant proportionnellement à des poids, sans perdre un centime :
   * le reste d'arrondi est porté par la dernière part non nulle.
   */
  allocate(total: MoneyInput, weights: MoneyInput[]): string[] {
    const totalMinor = toMinor(total);
    const w = weights.map((x) => toQuantityMinor(x));
    const sum = w.reduce((a, b) => a + b, 0n);
    if (sum === 0n) return weights.map(() => "0.00");
    const parts = w.map((x) => divRoundHalfUp(totalMinor * x, sum));
    const allocated = parts.reduce((a, b) => a + b, 0n);
    const remainder = totalMinor - allocated;
    if (remainder !== 0n) {
      let last = parts.length - 1;
      while (last > 0 && w[last] === 0n) last -= 1;
      parts[last] = (parts[last] ?? 0n) + remainder;
    }
    return parts.map(fromMinor);
  },
};

export const quantity = {
  zero: "0.000",
  normalize: (value: MoneyInput): string =>
    formatMinor(toQuantityMinor(value), QUANTITY_FACTOR, QUANTITY_SCALE),
  add: (...values: MoneyInput[]): string =>
    formatMinor(values.reduce<bigint>((s, v) => s + toQuantityMinor(v), 0n), QUANTITY_FACTOR, QUANTITY_SCALE),
  subtract: (a: MoneyInput, b: MoneyInput): string =>
    formatMinor(toQuantityMinor(a) - toQuantityMinor(b), QUANTITY_FACTOR, QUANTITY_SCALE),
  compare(a: MoneyInput, b: MoneyInput): -1 | 0 | 1 {
    const diff = toQuantityMinor(a) - toQuantityMinor(b);
    return diff === 0n ? 0 : diff > 0n ? 1 : -1;
  },
  isZero: (a: MoneyInput): boolean => toQuantityMinor(a) === 0n,
  isPositive: (a: MoneyInput): boolean => toQuantityMinor(a) > 0n,
  min: (a: MoneyInput, b: MoneyInput): string =>
    formatMinor(toQuantityMinor(a) <= toQuantityMinor(b) ? toQuantityMinor(a) : toQuantityMinor(b), QUANTITY_FACTOR, QUANTITY_SCALE),
};

export interface CurrencyFormatOptions {
  currency?: string;
  locale?: string;
  decimals?: number;
}

/** Les devises préparées par le système (§44). */
export const CURRENCIES = ["XAF", "XOF", "NGN", "GHS", "KES", "MAD", "USD", "EUR", "CNY"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

export const CURRENCY_DECIMALS: Record<string, number> = { XAF: 0, XOF: 0, NGN: 2, GHS: 2, KES: 2, MAD: 2, USD: 2, EUR: 2, CNY: 2 };

/** Affichage uniquement — ne jamais réinjecter une chaîne formatée dans un calcul. */
export function formatMoney(value: MoneyInput, options: CurrencyFormatOptions = {}): string {
  const currency = options.currency ?? "XAF";
  const locale = options.locale ?? "fr-FR";
  const decimals = options.decimals ?? CURRENCY_DECIMALS[currency] ?? 2;
  const asNumber = Number(money.normalize(value));
  const formatted = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(asNumber);
  // « FCFA » est l'usage en Afrique centrale ; le code ISO XAF ne parle à personne au comptoir.
  return currency === "XAF" ? formatted.replace("XAF", "FCFA") : formatted;
}
