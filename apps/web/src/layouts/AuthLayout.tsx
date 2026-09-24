import { useTranslation } from "react-i18next";
import { Outlet } from "react-router-dom";
import { SUPPORTED_LANGUAGES, changeLanguage, type LanguageCode } from "@/i18n";

/** L'enveloppe hors session : connexion, second facteur, mots de passe. */
export function AuthLayout() {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-ink-100">
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex flex-col items-center gap-3 text-center">
            <img src="/brand/logo-full.png" alt="TECHNOVA PHARMACY" className="h-40 w-auto rounded-2xl bg-white p-3 shadow-sm" />
            <p className="text-ink-500 text-sm">{t("common.productTagline")}</p>
          </div>
          <div className="card p-6">
            <Outlet />
          </div>
        </div>
      </div>
      <footer className="flex items-center justify-center gap-3 pb-6 text-xs text-ink-500">
        <select
          value={i18n.language}
          onChange={(event) => void changeLanguage(event.target.value as LanguageCode)}
          className="rounded-md border border-ink-300 bg-surface px-2 py-1.5 text-sm text-ink-700"
          aria-label={t("common.language")}
        >
          {SUPPORTED_LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>
              {language.label}
            </option>
          ))}
        </select>
        <span>{t("common.appName")}</span>
      </footer>
    </div>
  );
}
