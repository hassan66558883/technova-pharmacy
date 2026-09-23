import { useQuery } from "@tanstack/react-query";
import { Package, ScanLine, Tag, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { BarcodeScanner, interpretScan } from "@/components/scan/BarcodeScanner";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SectionCard, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatMoney, formatQuantity } from "@/utils/format";

/**
 * L'écran de scan (§43), pensé pour un téléphone en entrepôt.
 *
 * Un code-barres produit ouvre la fiche avec son stock ; le QR d'une livraison
 * mène au bon de livraison. Le même écran sert les deux : celui qui scanne ne
 * sait pas toujours ce qu'il a sous les yeux.
 */

interface ProductHit {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  genericName: string | null;
  barcode: string | null;
  sku: string | null;
  form: string | null;
  dosage: string | null;
  packaging: string | null;
  salePrice: string;
  status: string;
  imageUrl: string | null;
  unit: { symbol: string | null } | null;
}

interface StockSummary {
  totalOnHand: string;
  totalReserved: string;
  byWarehouse: Array<{ warehouseId: string; warehouseName: string; quantityOnHand: string; quantityReserved: string }>;
  batches: Array<{ id: string; batchNumber: string; expiresAt: string | null; status: string; quantityOnHand: string }>;
}

export function ScanPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const currency = user?.companyCurrency ?? "XAF";
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const product = useQuery({
    queryKey: ["scan", "product", code],
    queryFn: () => api<ProductHit>(`/produits/code-barres/${encodeURIComponent(code!)}`),
    enabled: Boolean(code) && can("products.view"),
    retry: false,
  });

  const summary = useQuery({
    queryKey: ["scan", "stock", product.data?.id],
    queryFn: () => api<StockSummary>(`/stocks/produits/${product.data!.id}/resume`),
    enabled: Boolean(product.data?.id) && can("stock.view"),
    retry: false,
  });

  const onDetected = (value: string) => {
    setError(null);
    const target = interpretScan(value);
    if (target.kind === "delivery") {
      navigate(`/verification/${target.qrToken}`);
      return;
    }
    if (target.kind === "batch") {
      navigate(`/stocks/lots?q=${encodeURIComponent(target.id)}`);
      return;
    }
    if (target.kind === "product") {
      setCode(target.code);
      return;
    }
    setError(t("scan.errors.unreadable"));
  };

  const hit = product.data;
  const localName = i18n.language === "ar" && hit?.nameAr ? hit.nameAr : hit?.name;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <PageHeader title={t("scan.title")} subtitle={t("scan.subtitle")} />

      <SectionCard title={t("scan.scanner")} bodyClassName="p-5">
        <BarcodeScanner onDetected={onDetected} autoStart={false} />
        <p className="text-ink-500 mt-3 text-xs">{t("scan.acceptedHint")}</p>
      </SectionCard>

      {error ? <ErrorNotice message={error} /> : null}

      {code && !can("products.view") ? <ErrorNotice message={t("scan.errors.noProductAccess")} /> : null}

      {code && can("products.view") ? (
        product.isLoading ? (
          <TableSkeleton rows={4} columns={2} />
        ) : product.isError || !hit ? (
          <div className="card">
            <EmptyState
              icon={<ScanLine className="size-6" aria-hidden />}
              title={t("scan.notFound", { code })}
              description={apiErrorMessage(product.error, t)}
              action={
                <Button variant="secondary" onClick={() => setCode(null)}>
                  {t("scan.scanAgain")}
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <SectionCard
              title={t("scan.product")}
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" icon={<Tag className="size-4" aria-hidden />} onClick={() => navigate(`/produits/${hit.id}/etiquette`)}>
                    {t("scan.label")}
                  </Button>
                  <Button size="sm" icon={<Package className="size-4" aria-hidden />} onClick={() => navigate(`/produits/${hit.id}`)}>
                    {t("scan.openProduct")}
                  </Button>
                </div>
              }
              bodyClassName="p-5"
            >
              <div className="flex flex-wrap items-start gap-4">
                {hit.imageUrl ? <img src={hit.imageUrl} alt="" className="border-ink-200 size-20 shrink-0 rounded-lg border bg-white object-contain p-1" /> : null}
                <div className="min-w-0 flex-1">
                  <p className="text-ink-900 text-lg font-bold">{localName}</p>
                  <p className="text-ink-500 text-sm">{[hit.code, hit.genericName, hit.dosage, hit.form].filter(Boolean).join(" · ")}</p>
                  <div className="mt-2">
                    <StatusBadge status={hit.status} />
                  </div>
                </div>
              </div>
              <dl className="mt-4 grid gap-4 sm:grid-cols-3">
                <Detail label={t("scan.barcode")}>
                  <span className="font-mono">{hit.barcode ?? "—"}</span>
                </Detail>
                <Detail label={t("scan.sku")}>{hit.sku ?? "—"}</Detail>
                <Detail label={t("scan.salePrice")}>
                  <span className="tabular font-semibold">{formatMoney(hit.salePrice, currency)}</span>
                </Detail>
              </dl>
            </SectionCard>

            {can("stock.view") ? (
              summary.isLoading ? (
                <TableSkeleton rows={3} columns={3} />
              ) : summary.isError || !summary.data ? (
                <ErrorNotice message={apiErrorMessage(summary.error, t)} />
              ) : (
                <SectionCard title={t("scan.stock")} bodyClassName="p-5">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <StatCard label={t("scan.onHand")} value={formatQuantity(summary.data.totalOnHand)} caption={hit.unit?.symbol ?? undefined} />
                    <StatCard label={t("scan.reserved")} value={formatQuantity(summary.data.totalReserved)} tone="warning" />
                    <StatCard label={t("scan.available")} value={formatQuantity(String(Number(summary.data.totalOnHand) - Number(summary.data.totalReserved)))} tone="success" />
                  </div>
                  {summary.data.byWarehouse.length > 0 ? (
                    <div className="mt-4">
                      <TableShell minWidth="24rem">
                        <thead>
                          <tr>
                            <Th>{t("scan.warehouse")}</Th>
                            <Th align="end">{t("scan.onHand")}</Th>
                            <Th align="end">{t("scan.reserved")}</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.data.byWarehouse.map((row) => (
                            <Tr key={row.warehouseId}>
                              <Td className="text-ink-900 font-semibold">{row.warehouseName}</Td>
                              <Td align="end" className="tabular">
                                {formatQuantity(row.quantityOnHand)}
                              </Td>
                              <Td align="end" className="tabular">
                                {formatQuantity(row.quantityReserved)}
                              </Td>
                            </Tr>
                          ))}
                        </tbody>
                      </TableShell>
                    </div>
                  ) : null}
                  {summary.data.batches.length > 0 ? (
                    <div className="mt-4">
                      <h3 className="text-ink-700 mb-2 text-sm font-bold">{t("scan.batches")}</h3>
                      <TableShell minWidth="28rem">
                        <thead>
                          <tr>
                            <Th>{t("scan.batchNumber")}</Th>
                            <Th>{t("scan.expiresAt")}</Th>
                            <Th>{t("common.status")}</Th>
                            <Th align="end">{t("scan.onHand")}</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.data.batches.map((batch) => (
                            <Tr key={batch.id}>
                              <Td className="font-mono text-xs">{batch.batchNumber}</Td>
                              <Td>{formatDate(batch.expiresAt)}</Td>
                              <Td>
                                <StatusBadge status={batch.status} />
                              </Td>
                              <Td align="end" className="tabular">
                                {formatQuantity(batch.quantityOnHand)}
                              </Td>
                            </Tr>
                          ))}
                        </tbody>
                      </TableShell>
                    </div>
                  ) : null}
                </SectionCard>
              )
            ) : null}

            <div className="flex justify-center">
              <Button variant="secondary" onClick={() => setCode(null)}>
                {t("scan.scanAgain")}
              </Button>
            </div>
          </>
        )
      ) : null}

      {!code ? (
        <p className="text-ink-500 text-center text-xs">
          {t("scan.deliveryHint")} <Link to="/livraisons" className="text-brand-700 font-semibold hover:underline">{t("scan.deliveries")}</Link>
          <Truck className="ms-1 inline size-3.5" aria-hidden />
        </p>
      ) : null}
    </div>
  );
}
