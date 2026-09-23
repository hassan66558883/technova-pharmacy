import { Search } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Badge, type Tone } from "@/components/ui/Badge";
import { formatQuantity } from "@/utils/format";

/** Types des réponses de l'API stock, partagés par les pages du module. */

export interface StockLevelRow {
  productId: string;
  productCode: string;
  productName: string;
  genericName: string | null;
  unitSymbol: string | null;
  categoryName: string | null;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  quantityOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
  value: string;
  minStock: string;
  maxStock: string;
  reorderPoint: string;
  batchCount: number;
  level: "OK" | "LOW" | "OUT";
}

export interface MovementRow {
  id: string;
  transactionType: string;
  quantity: string;
  balanceAfter: string | null;
  unitCost: string;
  totalCost: string;
  referenceType: string | null;
  referenceId: string | null;
  referenceNumber: string | null;
  reason: string | null;
  notes: string | null;
  createdAt: string;
  product: { id: string; code: string; name: string; unitSymbol: string | null };
  warehouse: { id: string; code: string; name: string };
  batch: { id: string; batchNumber: string; expiresAt: string } | null;
  user: { id: string; fullName: string } | null;
  sourceLocation: { id: string; code: string } | null;
  destinationLocation: { id: string; code: string } | null;
}

export interface BatchRow {
  id: string;
  batchNumber: string;
  manufacturedAt: string | null;
  expiresAt: string;
  daysLeft: number;
  receivedAt: string;
  receivedQuantity: string;
  unitCost: string;
  status: string;
  statusReason: string | null;
  releasedAt: string | null;
  qualityNotes: string | null;
  sourceType: string | null;
  product: { id: string; code: string; name: string; unitSymbol: string | null };
  supplier: { id: string; name: string } | null;
  manufacturer: { id: string; name: string } | null;
  quantityOnHand: string;
  quantityReserved: string;
  value: string;
  levels: Array<{ warehouseId: string; warehouseName: string; warehouseCode: string; locationId: string | null; locationCode: string | null; quantityOnHand: string; quantityReserved: string }>;
  movements?: MovementRow[];
}

export interface TransferItemRow {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unitSymbol: string | null;
  batchId: string | null;
  batchNumber: string | null;
  batchExpiresAt: string | null;
  quantity: string;
  receivedQuantity: string;
  unitCost: string;
}

export interface TransferRow {
  id: string;
  number: string;
  status: string;
  notes: string | null;
  fromWarehouse: { id: string; code: string; name: string };
  toWarehouse: { id: string; code: string; name: string };
  requestedById: string | null;
  approvedAt: string | null;
  shippedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  totalValue: string;
  items: TransferItemRow[];
}

export interface AdjustmentItemRow {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unitSymbol: string | null;
  batchId: string | null;
  batchNumber: string | null;
  locationCode: string | null;
  quantityBefore: string;
  quantityAfter: string;
  difference: string;
  unitCost: string;
  value: string;
}

export interface AdjustmentRow {
  id: string;
  number: string;
  status: string;
  reasonCode: string;
  reason: string;
  notes: string | null;
  totalValue: string;
  warehouse: { id: string; code: string; name: string };
  requestedById: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  createdAt: string;
  items: AdjustmentItemRow[];
}

export interface CountItemRow {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unitSymbol: string | null;
  batchId: string | null;
  batchNumber: string | null;
  batchExpiresAt: string | null;
  locationCode: string | null;
  expectedQuantity: string;
  countedQuantity: string | null;
  difference: string | null;
  countedAt: string | null;
  notes: string | null;
}

export interface CountRow {
  id: string;
  number: string;
  status: string;
  notes: string | null;
  warehouse: { id: string; code: string; name: string };
  startedAt: string | null;
  completedAt: string | null;
  approvedAt: string | null;
  adjustmentId: string | null;
  createdAt: string;
  itemCount: number;
  countedCount: number;
  discrepancyCount: number;
  items?: CountItemRow[];
}

export interface ExpiryItem {
  batchId: string;
  batchNumber: string;
  status: string;
  productId: string;
  productCode: string;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  quantity: string;
  unitCost: string;
  value: string;
  expiresAt: string;
  daysLeft: number;
}

export interface ExpiryBucket {
  count: number;
  quantity: string;
  value: string;
  items: ExpiryItem[];
}

export interface ExpiryDashboard {
  generatedAt: string;
  expired: ExpiryBucket;
  within30: ExpiryBucket;
  within60: ExpiryBucket;
  within90: ExpiryBucket;
}

export const BATCH_TRANSITIONS: Record<string, string[]> = {
  RECEIVED: ["QUARANTINE", "QUALITY_CONTROL", "EXPIRED"],
  QUARANTINE: ["QUALITY_CONTROL", "EXPIRED"],
  QUALITY_CONTROL: ["RELEASED", "BLOCKED", "EXPIRED"],
  RELEASED: ["BLOCKED", "RECALLED", "EXPIRED"],
  BLOCKED: ["RELEASED", "DESTROYED", "EXPIRED"],
  RECALLED: ["DESTROYED"],
  EXPIRED: ["DESTROYED"],
  DESTROYED: [],
};

/** Les permissions que l'API exige pour chaque statut visé (voir StockService.assertTransitionPermission). */
export function permissionsForTransition(from: string, to: string): string[] {
  switch (to) {
    case "RELEASED":
      return from === "BLOCKED" ? ["quality.release"] : ["batches.release", "quality.release"];
    case "BLOCKED":
    case "RECALLED":
      return ["batches.block", "quality.block"];
    case "QUALITY_CONTROL":
    case "QUARANTINE":
      return ["batches.update", "quality.update"];
    case "DESTROYED":
      return ["stock.adjust"];
    case "EXPIRED":
      return ["expiry.update"];
    default:
      return [];
  }
}

export const REASON_REQUIRED_STATUSES = new Set(["BLOCKED", "RECALLED", "DESTROYED"]);

/** La quantité signée d'un mouvement : verte en entrée, rouge en sortie. */
export function SignedQuantity({ value, unit }: { value: string; unit?: string | null }) {
  const negative = value.startsWith("-");
  return (
    <span className={`tabular font-semibold ${negative ? "text-bad-700" : "text-good-700"}`}>
      {negative ? "" : "+"}
      {formatQuantity(value)}
      {unit ? <span className="text-ink-500 ms-1 text-xs font-normal">{unit}</span> : null}
    </span>
  );
}

/** Le niveau d'une ligne de stock : OK, faible, rupture. */
export function LevelBadge({ level }: { level: StockLevelRow["level"] }) {
  const { t } = useTranslation();
  const tone: Tone = level === "OUT" ? "danger" : level === "LOW" ? "warning" : "success";
  return (
    <Badge tone={tone} dot>
      {t(`stock.levels.level.${level}`)}
    </Badge>
  );
}

/** Jours restants avant expiration, coloré par horizon. */
export function DaysLeftBadge({ days }: { days: number }) {
  const { t } = useTranslation();
  const tone: Tone = days < 0 ? "danger" : days <= 30 ? "danger" : days <= 60 ? "warning" : days <= 90 ? "info" : "neutral";
  return <Badge tone={tone}>{days < 0 ? t("stock.expiry.expiredSince", { count: Math.abs(days) }) : t("stock.expiry.daysLeft", { count: days })}</Badge>;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative min-w-64 flex-1">
      <Search className="text-ink-400 pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border-ink-200 bg-surface text-ink-900 h-10 w-full rounded-lg border ps-9 pe-3 text-sm" aria-label={t("common.search")} />
    </div>
  );
}

/** L'identifiant de la fiche ouverte, porté par `?id=` pour qu'un lien de notification l'ouvre directement. */
export function useDetailParam(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback(
    (id: string | null) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (id) next.set("id", id);
        else next.delete("id");
        return next;
      }),
    [setParams],
  );
  return [params.get("id"), set];
}
