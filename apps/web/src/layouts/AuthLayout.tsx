import { BarChart3, ClipboardList, Pill, ShieldCheck, ShoppingCart, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router-dom";
import { SUPPORTED_LANGUAGES, changeLanguage, type LanguageCode } from "@/i18n";

/** Les six piliers, dans les couleurs de l'affiche TECHNOTCHAD. */
const PILLARS = [
  { key: "stock", icon: Pill, tone: "bg-emerald-500" },
  { key: "sales", icon: ShoppingCart, tone: "bg-blue-600" },
  { key: "customers", icon: Users, tone: "bg-orange-500" },
  { key: "orders", icon: ClipboardList, tone: "bg-violet-600" },
  { key: "reports", icon: BarChart3, tone: "bg-rose-500" },
  { key: "security", icon: ShieldCheck, tone: "bg-teal-500" },
] as const;

/** L'enveloppe hors session : la vitrine TECHNOTCHAD à gauche, le formulaire à droite. */
export function AuthLayout() {
  const { t, i18n } = useTranslation();
  return (
    <div className="bg-ink-50 flex min-h-dvh">
      <section className="from-navy-950 via-navy-900 to-brand-700 relative hidden w-[46%] max-w-2xl flex-col justify-between overflow-hidden bg-gradient-to-br p-10 text-white lg:flex xl:p-14">
        <span className="bg-accent-500/25 pointer-events-none absolute -end-24 -top-24 size-96 rounded-full blur-3xl" aria-hidden />
        <span className="bg-brand-500/30 pointer-events-none absolute -bottom-32 -start-20 size-96 rounded-full blur-3xl" aria-hidden />
        <img src="/brand/logo-white.svg" alt="TECHNOVA PHARMACY — TECHNOTCHAD" className="relative h-14 w-auto self-start" />
        <div className="relative">
          <h1 className="text-4xl leading-[1.1] font-extrabold tracking-tight text-white xl:text-5xl">
            {t("authShowcase.titleLine1")}
            <br />
            <span className="text-accent-500">{t("authShowcase.titleLine2")}</span>
          </h1>
          <p className="mt-4 max-w-md text-lg text-white/75">{t("authShowcase.subtitle")}</p>
          <ul className="mt-10 grid grid-cols-2 gap-x-6 gap-y-5 xl:grid-cols-3">
            {PILLARS.map((p) => (
              <li key={p.key} className="flex items-start gap-3">
                <span className={`${p.tone} grid size-11 shrink-0 place-items-center rounded-full shadow-lg ring-4 ring-white/10`}>
                  <p.icon className="size-5 text-white" aria-hidden />
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-bold text-white">{t(`authShowcase.pillars.${p.key}.title`)}</span>
                  <span className="block text-xs text-white/60">{t(`authShowcase.pillars.${p.key}.text`)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/55 italic">{t("authShowcase.motto")}</p>
      </section>

      <div className="flex flex-1 flex-col">
        <div className="flex flex-1 items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-sm">
            <div className="mb-8 flex flex-col items-center gap-3 text-center lg:items-start lg:text-start">
              <img src="/brand/logo-full.svg" alt="TECHNOVA PHARMACY" className="h-16 w-auto lg:hidden" />
              <p className="text-ink-500 text-sm">{t("common.productTagline")}</p>
            </div>
            <div className="card p-6 sm:p-7">
              <Outlet />
            </div>
          </div>
        </div>
        <footer className="text-ink-500 flex items-center justify-center gap-3 pb-6 text-xs">
          <select
            value={i18n.language}
            onChange={(event) => void changeLanguage(event.target.value as LanguageCode)}
            className="border-ink-300 bg-surface text-ink-700 rounded-full border px-3 py-1.5 text-sm"
            aria-label={t("common.language")}
          >
            {SUPPORTED_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {language.label}
              </option>
            ))}
          </select>
          <span>
            <span className="text-navy-900 font-bold dark:text-white">TECHN<span className="text-accent-500">O</span>TCHAD</span> · {t("common.appName")}
          </span>
        </footer>
      </div>
    </div>
  );
}
