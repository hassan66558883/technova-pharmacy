import { useQuery } from "@tanstack/react-query";
import type { Tone } from "@/components/ui/Badge";
import { apiList, getAccessToken } from "@/services/api";

/** Types de l'API livraisons et logistique tels que le client web les consomme. */

export interface DeliveryAddress {
  label: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  contactName: string | null;
  latitude: string | null;
  longitude: string | null;
}

export interface DeliveryItemRow {
  id: string;
  salesOrderItemId: string;
  productId: string;
  productCode: string;
  productName: string;
  unitSymbol: string | null;
  batchId: string;
  batchNumber: string;
  batchExpiresAt: string;
  batchStatus: string;
  locationId: string | null;
  locationCode: string | null;
  quantity: string;
  pickedQuantity: string;
  deliveredQuantity: string;
  unitCost: string;
}

export interface DeliveryPod {
  recipientName: string | null;
  signatureUrl: string | null;
  photoUrl: string | null;
  at: string;
  comment: string | null;
  latitude: string | null;
  longitude: string | null;
}

export interface DeliveryRow {
  id: string;
  number: string;
  status: string;
  salesOrderId: string;
  salesOrder: { id: string; number: string; status: string; paymentMode: string; customerReference: string | null };
  customerId: string;
  customer: { id: string; code: string; name: string; phone: string | null; address: string | null; city: string | null; country: string | null; contactName: string | null };
  warehouse: { id: string; code: string; name: string };
  address: DeliveryAddress | null;
  driver: { id: string; name: string; phone: string | null } | null;
  vehicle: { id: string; plateNumber: string; model: string | null; refrigerated: boolean } | null;
  routeName: string | null;
  routeOrder: number | null;
  plannedAt: string | null;
  notes: string | null;
  packages: number | null;
  preparedById: string | null;
  preparedAt: string | null;
  packedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  failedReason: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  qrToken: string;
  pod: DeliveryPod | null;
  createdAt: string;
  updatedAt: string;
  totalQuantity: string;
  items: DeliveryItemRow[];
}

export type ExpiryState = "OK" | "EXPIRING" | "EXPIRED" | "NONE";

export interface DriverRow {
  id: string;
  name: string;
  phone: string | null;
  licenseNumber: string | null;
  licenseExpiresAt: string | null;
  licenseDaysLeft: number | null;
  licenseState: ExpiryState;
  status: string;
  notes: string | null;
  userId: string | null;
  user: { id: string; fullName: string; email: string } | null;
  openDeliveries: number;
}

export interface VehicleRow {
  id: string;
  plateNumber: string;
  model: string | null;
  capacityKg: string | null;
  refrigerated: boolean;
  insuranceExpiresAt: string | null;
  insuranceDaysLeft: number | null;
  insuranceState: ExpiryState;
  inspectionExpiresAt: string | null;
  inspectionDaysLeft: number | null;
  inspectionState: ExpiryState;
  status: string;
  notes: string | null;
  openDeliveries: number;
}

export interface DeliveryDocument {
  kind: "delivery-note" | "picking-list" | "packing-list";
  company: { name: string; legalName: string | null; logoUrl: string | null; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; licenseNumber: string | null };
  preparedBy: string | null;
  verificationUrl: string;
  delivery: DeliveryRow;
}

export interface RouteResponse {
  driver: { id: string; name: string; phone: string | null } | null;
  date: string | null;
  deliveries: DeliveryRow[];
}

export interface VerifyResult {
  number: string;
  status: string;
  companyName: string;
  customerName: string;
  plannedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  recipientName: string | null;
  itemCount: number;
}

/** Ce que l'API commandes (module ventes) renvoie et dont la création d'un bon a besoin. */
export interface OrderOption {
  id: string;
  number: string;
  status: string;
  total?: string;
  customerId?: string;
  customer: { id?: string; name: string };
}

export const OPEN_STATUSES = ["PREPARING", "READY", "SHIPPED", "IN_TRANSIT"];
export const OUT_STATUSES = ["SHIPPED", "IN_TRANSIT"];

export function expiryTone(state: ExpiryState): Tone {
  if (state === "EXPIRED") return "danger";
  if (state === "EXPIRING") return "warning";
  if (state === "OK") return "success";
  return "neutral";
}

/** Lien d'itinéraire vers l'adresse figée : coordonnées si connues, sinon le texte. */
export function mapsUrl(address: DeliveryAddress | null): string | null {
  if (!address) return null;
  const destination = address.latitude && address.longitude ? `${address.latitude},${address.longitude}` : [address.address, address.city, address.country].filter(Boolean).join(", ");
  if (!destination) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

export function addressLines(address: DeliveryAddress | null): string[] {
  if (!address) return [];
  return [address.address, [address.city, address.country].filter(Boolean).join(", ")].filter((line): line is string => Boolean(line));
}

export function useDrivers(enabled = true) {
  return useQuery({
    queryKey: ["fleet", "drivers", "picker"],
    queryFn: () => apiList<DriverRow>("/logistique/chauffeurs", { query: { status: "ACTIVE", pageSize: 200 } }),
    enabled,
    staleTime: 60_000,
  });
}

export function useVehicles(enabled = true) {
  return useQuery({
    queryKey: ["fleet", "vehicles", "picker"],
    queryFn: () => apiList<VehicleRow>("/logistique/vehicules", { query: { status: "ACTIVE", pageSize: 200 } }),
    enabled,
    staleTime: 60_000,
  });
}

const BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api/v1";

/** Le QR du bon (SVG généré par l'API) en URL de données, pour un `<img>` — le jeton reste en mémoire, jamais dans le lien. */
export function useQrImage(deliveryId: string | null | undefined) {
  return useQuery({
    queryKey: ["deliveries", deliveryId, "qr"],
    enabled: Boolean(deliveryId),
    staleTime: 3_600_000,
    queryFn: async () => {
      const token = getAccessToken();
      const response = await fetch(`${BASE_URL}/livraisons/${deliveryId}/qr.svg`, { credentials: "include", headers: token ? { authorization: `Bearer ${token}` } : {} });
      if (!response.ok) throw new Error(String(response.status));
      return `data:image/svg+xml;utf8,${encodeURIComponent(await response.text())}`;
    },
  });
}
