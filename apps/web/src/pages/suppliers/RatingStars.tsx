import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";

/** La note 1–5 d'un fournisseur, lisible aussi par un lecteur d'écran. */
export function RatingStars({ value }: { value: number | null }) {
  const { t } = useTranslation();
  if (value === null) return <span className="text-ink-400">—</span>;
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={t("suppliers.ratingOf", { value })} title={t("suppliers.ratingOf", { value })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`size-3.5 ${n <= value ? "fill-warn-500 text-warn-500" : "text-ink-300"}`} aria-hidden />
      ))}
    </span>
  );
}
