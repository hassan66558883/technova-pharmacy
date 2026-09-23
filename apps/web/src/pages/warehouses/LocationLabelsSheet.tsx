import { useQuery } from "@tanstack/react-query";
import { Printer, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { ErrorNotice } from "@/components/ui/Spinner";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { encodeCode128B } from "@/utils/barcode";
import { localizedName, type LabelSheet } from "./types";

/**
 * La planche d'étiquettes : un code lisible et son Code 128 par emplacement,
 * rendu côté client en SVG. `.paper` garde la feuille blanche même en mode
 * sombre ; à l'impression, seule la planche reste.
 */

const MODULE = 1.6;
const BAR_HEIGHT = 44;

function Barcode({ value }: { value: string }) {
  const encoded = useMemo(() => {
    try {
      return encodeCode128B(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!encoded) return <span className="text-bad-700 text-xs">{value}</span>;
  return (
    <svg viewBox={`0 0 ${encoded.width * MODULE} ${BAR_HEIGHT}`} width="100%" height={BAR_HEIGHT} preserveAspectRatio="xMidYMid meet" shapeRendering="crispEdges" role="img" aria-label={value} className="block fill-black">
      {encoded.bars.map((bar, index) => (
        <rect key={index} x={bar.x * MODULE} y={0} width={bar.width * MODULE} height={BAR_HEIGHT} />
      ))}
    </svg>
  );
}

export function LocationLabelsSheet({ warehouseId, zoneId, onClose }: { warehouseId: string; zoneId: string | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const sheet = useQuery({
    queryKey: ["warehouse", warehouseId, "labels", zoneId],
    queryFn: () => api<LabelSheet>(`/entrepots/${warehouseId}/emplacements/etiquettes`, { query: { zoneId: zoneId ?? undefined } }),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-ink-900 text-[15px] font-bold">{t("warehouses.location.labelsTitle")}</h2>
          {sheet.data ? <p className="text-ink-500 text-xs">{t("warehouses.location.labelsCount", { count: sheet.data.labels.length })}</p> : null}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={<X className="size-4" aria-hidden />} onClick={onClose}>
            {t("warehouses.location.closePreview")}
          </Button>
          <Button size="sm" icon={<Printer className="size-4" aria-hidden />} disabled={!sheet.data || sheet.data.labels.length === 0} onClick={() => window.print()}>
            {t("warehouses.location.print")}
          </Button>
        </div>
      </div>
      {sheet.isLoading ? (
        <TableSkeleton rows={3} columns={3} />
      ) : sheet.error ? (
        <ErrorNotice message={apiErrorMessage(sheet.error, t)} />
      ) : sheet.data && sheet.data.labels.length === 0 ? (
        <p className="text-ink-500 py-8 text-center text-sm">{t("warehouses.location.labelsEmpty")}</p>
      ) : sheet.data ? (
        <div className="paper border-ink-200 rounded-lg border bg-white p-4 text-black print:border-0 print:p-0" dir={i18n.dir()}>
          <header className="mb-3 flex items-baseline justify-between gap-3 border-b border-black/20 pb-2 text-xs">
            <span className="font-semibold">
              {localizedName(sheet.data.warehouse, i18n.language)} · {sheet.data.warehouse.code}
            </span>
            <span>{t("warehouses.location.labelsCount", { count: sheet.data.labels.length })}</span>
          </header>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 print:grid-cols-3">
            {sheet.data.labels.map((label) => (
              <figure key={label.id} className="flex break-inside-avoid flex-col items-center gap-1 rounded border border-dashed border-black/30 p-2 print:rounded-none">
                <figcaption className="w-full text-center">
                  <span className="block font-mono text-base font-bold tracking-wide">{label.code}</span>
                  <span className="block text-[10px] text-black/70">
                    {label.zone ? `${label.zone.code} · ${localizedName(label.zone, i18n.language)}` : t("warehouses.location.noZone")}
                  </span>
                </figcaption>
                <Barcode value={label.barcode} />
                <span className="font-mono text-[10px] tracking-wider">{label.barcode}</span>
              </figure>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
