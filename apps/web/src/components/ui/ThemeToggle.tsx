import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

type Theme = "light" | "dark" | "system";
const KEY = "medpharma.theme";

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      if (theme === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, theme);
    } catch {
      /* préférence non mémorisée */
    }
  }, [theme]);

  const options: { value: Theme; icon: typeof Sun; labelKey: string }[] = [
    { value: "light", icon: Sun, labelKey: "theme.light" },
    { value: "dark", icon: Moon, labelKey: "theme.dark" },
    { value: "system", icon: Monitor, labelKey: "theme.system" },
  ];

  return (
    <div role="radiogroup" aria-label={t("theme.label")} className="bg-white/10 hidden items-center gap-0.5 rounded-lg p-0.5 sm:inline-flex">
      {options.map((option) => {
        const active = option.value === theme;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={t(option.labelKey)}
            aria-label={t(option.labelKey)}
            onClick={() => setTheme(option.value)}
            className={`grid size-7 place-items-center rounded-md transition-all ${active ? "bg-white text-brand-700 shadow-xs" : "text-white/80 hover:text-white"}`}
          >
            <option.icon className="size-3.5" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
