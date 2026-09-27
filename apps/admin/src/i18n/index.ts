import i18n from "i18next";
import { initReactI18next } from "react-i18next";

/**
 * Internationalisation. Deux langues officielles : le français par défaut et
 * l'arabe, affiché de droite à gauche.
 * Aucune chaîne visible n'est écrite directement dans un composant — tout passe
 * par une clé.
 *
 * Les catalogues sont découpés par module : `locales/fr/<module>.json` et son
 * jumeau `locales/ar/<module>.json`. Ils sont fusionnés ici ; une clé absente
 * en arabe retombe sur le français.
 *
 * Le choix de langue est enregistré dans le profil utilisateur côté serveur ;
 * le navigateur n'en garde qu'une copie pour l'écran de connexion.
 */

export const SUPPORTED_LANGUAGES = [
  { code: "fr", label: "Français", dir: "ltr" },
  { code: "ar", label: "العربية", dir: "rtl" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

type Catalogue = Record<string, unknown>;

function deepMerge(target: Catalogue, source: Catalogue): Catalogue {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (value && typeof value === "object" && !Array.isArray(value) && existing && typeof existing === "object") {
      target[key] = deepMerge({ ...(existing as Catalogue) }, value as Catalogue);
    } else {
      target[key] = value;
    }
  }
  return target;
}

export function mergeCatalogues(modules: Record<string, { default: Catalogue } | Catalogue>): Catalogue {
  const out: Catalogue = {};
  for (const path of Object.keys(modules).sort()) {
    const mod = modules[path] as { default?: Catalogue } & Catalogue;
    deepMerge(out, (mod.default ?? mod) as Catalogue);
  }
  return out;
}

const fr = mergeCatalogues(import.meta.glob("../locales/fr/*.json", { eager: true }) as Record<string, Catalogue>);
const ar = mergeCatalogues(import.meta.glob("../locales/ar/*.json", { eager: true }) as Record<string, Catalogue>);

const STORAGE_KEY = "technova.admin.language";

export function isLanguage(value: unknown): value is LanguageCode {
  return SUPPORTED_LANGUAGES.some((l) => l.code === value);
}

function initialLanguage(): LanguageCode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    /* stockage indisponible */
  }
  const browser = typeof navigator === "undefined" ? "fr" : (navigator.language ?? "fr").slice(0, 2);
  return isLanguage(browser) ? browser : "fr";
}

export function applyDocumentLanguage(code: LanguageCode): void {
  if (typeof document === "undefined") return; // hors navigateur (tests)
  const language = SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
  document.documentElement.lang = language.code;
  document.documentElement.dir = language.dir;
}

/** Change la langue localement, sans perdre ce qui est à l'écran (§4). */
export async function changeLanguage(code: LanguageCode): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* une préférence mémorisée ne vaut pas une erreur */
  }
  await i18n.changeLanguage(code);
  applyDocumentLanguage(code);
}

export function currentLanguage(): LanguageCode {
  return isLanguage(i18n.language) ? i18n.language : "fr";
}

/**
 * Locale Intl pour dates et nombres. En arabe, les chiffres restent latins
 * (0-9), comme sur les tickets, les factures et les codes-barres au Tchad.
 */
export function intlLocale(): string {
  return currentLanguage() === "ar" ? "ar-TD-u-nu-latn" : "fr-FR";
}

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr }, ar: { translation: ar } },
  lng: initialLanguage(),
  fallbackLng: "fr",
  supportedLngs: ["fr", "ar"],
  interpolation: { escapeValue: false },
});

applyDocumentLanguage(currentLanguage());

export default i18n;
