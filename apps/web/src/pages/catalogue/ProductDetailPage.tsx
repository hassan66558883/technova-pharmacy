import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Copy, Download, ExternalLink, Pencil, Power, QrCode, Tag } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, StatCard, TableSkeleton } from "@/components/ui/Cards";
import { ConfirmDialog } from "@/components/ui/Modal";
import { PageHeader, PageTabs, TabPanel } from "@/components/ui/PageHeader";
import { EmptyState, TableShell, Td, Th, Tr } from "@/components/ui/Table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { api, ApiError, apiList, getAccessToken } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQuantity } from "@/utils/format";
import { localName, type ProductRow } from "./shared";

/** Le résumé de stock d'un produit, servi par le module stock. */
interface StockSummary {
  totalOnHand: string;
  totalReserved: string;
  byWarehouse: Array<{ warehouseId: string; warehouseName: string; quantityOnHand: string; quantityReserved: string }>;
  batches: Array<{ id: string; batchNumber: string; expiresAt: string | null; status: string; quantityOnHand: string; unitCost: string | null; supplierName: string | null }>;
}

interface AuditRow {
  id: string;
  action: string;
  summary: string | null;
  actorLabel: string | null;
  createdAt: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

type Tab = "sheet" | "stock" | "history";

export function ProductDetailPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { can, user } = useAuth();
  const [tab, setTab] = useState<Tab>("sheet");
  const [statusOpen, setStatusOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const currency = user?.companyCurrency ?? "XAF";

  const product = useQuery({ queryKey: ["products", id], queryFn: () => api<ProductRow>(`/produits/${id}`) });
  const stock = useQuery({
    queryKey: ["stock", "product", id],
    queryFn: () => api<StockSummary>(`/stocks/produits/${id}/resume`),
    enabled: tab === "stock",
    retry: false,
  });
  const history = useQuery({
    queryKey: ["audit", "product", id],
    queryFn: () => apiList<AuditRow>("/audit-logs", { query: { entityType: "product", entityId: id, pageSize: 50 } }),
    enabled: tab === "history" && can("audit.view"),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["products"] });
  };

  const setStatus = useMutation({
    mutationFn: (status: string) => api(`/produits/${id}/statut`, { method: "POST", body: { status } }),
    onSuccess: () => {
      toast.success(t("catalogue.products.statusUpdated"));
      setStatusOpen(false);
      invalidate();
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  const archive = useMutation({
    mutationFn: () => api(`/produits/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(t("catalogue.products.archived"));
      invalidate();
      navigate("/produits", { replace: true });
    },
    onError: (error) => toast.error(apiErrorMessage(error, t)),
  });

  if (product.isLoading) {
    return (
      <>
        <PageHeader title={t("catalogue.products.title")} />
        <TableSkeleton rows={6} columns={2} />
      </>
    );
  }
  if (product.isError || !product.data) {
    return (
      <>
        <PageHeader title={t("catalogue.products.title")} />
        <div className="card">
          <EmptyState title={product.error ? apiErrorMessage(product.error, t) : t("catalogue.products.notFound")} action={<Button variant="secondary" onClick={() => navigate("/produits")}>{t("catalogue.products.backToList")}</Button>} />
        </div>
      </>
    );
  }

  const p = product.data;
  const active = p.status === "ACTIVE";
  const stockMissing = stock.isError && stock.error instanceof ApiError && stock.error.status === 404;

  return (
    <>
      <PageHeader
        title={localName(p, i18n.language)}
        subtitle={[p.code, p.genericName, p.dosage, p.form].filter(Boolean).join(" · ")}
        trail={p.code}
        actions={
          <>
            <Button variant="secondary" icon={<Tag className="size-4" aria-hidden />} onClick={() => navigate(`/produits/${id}/etiquette`)}>
              {t("catalogue.label.action")}
            </Button>
            {can("products.update") ? (
              <>
                <Button variant="secondary" icon={<Power className="size-4" aria-hidden />} onClick={() => setStatusOpen(true)}>
                  {active ? t("catalogue.products.deactivate") : t("catalogue.products.activate")}
                </Button>
                <Button icon={<Pencil className="size-4" aria-hidden />} onClick={() => navigate(`/produits/${id}/modifier`)}>
                  {t("common.edit")}
                </Button>
              </>
            ) : null}
            {can("products.delete") ? (
              <Button variant="danger" icon={<Archive className="size-4" aria-hidden />} onClick={() => setArchiveOpen(true)}>
                {t("catalogue.products.archive")}
              </Button>
            ) : null}
          </>
        }
      />

      <PageTabs
        value={tab}
        onChange={setTab}
        label={t("catalogue.products.title")}
        options={[
          { value: "sheet", label: t("catalogue.products.tabs.sheet") },
          { value: "stock", label: t("catalogue.products.tabs.stock") },
          { value: "history", label: t("catalogue.products.tabs.history") },
        ]}
      />
      <TabPanel className="p-5">
        {tab === "sheet" ? (
          <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-start gap-5">
              {p.imageUrl ? <img src={p.imageUrl} alt="" className="border-ink-200 h-28 w-28 shrink-0 rounded-lg border bg-white object-contain p-1" /> : null}
              <div className="flex flex-wrap gap-2">
                <StatusBadge status={p.status} />
                <Badge tone="info">{t(`catalogue.types.${p.productType}`)}</Badge>
                <Badge tone="neutral">{t(`catalogue.storageConditions.${p.storageCondition}`)}</Badge>
                {p.requiresBatch ? <Badge tone="progress">{t("catalogue.products.requiresBatch")}</Badge> : null}
                {p.requiresSerial ? <Badge tone="progress">{t("catalogue.products.requiresSerial")}</Badge> : null}
                {p.isControlled ? <Badge tone="danger">{t("catalogue.products.isControlled")}</Badge> : null}
              </div>
            </div>

            <RegistrationQr productId={p.id} verificationUrl={p.verificationUrl} />

            <Section title={t("catalogue.products.sections.identification")}>
              <Detail label={t("common.code")}>
                <span className="font-mono">{p.code}</span>
              </Detail>
              <Detail label={t("catalogue.products.name")}>{p.name}</Detail>
              <Detail label={t("catalogue.products.nameAr")}>
                <span dir="rtl">{p.nameAr ?? "—"}</span>
              </Detail>
              <Detail label={t("catalogue.products.genericName")}>{p.genericName ?? "—"}</Detail>
              <Detail label={t("catalogue.products.barcode")}>
                <span className="font-mono">{p.barcode ?? "—"}</span>
              </Detail>
              <Detail label={t("catalogue.products.alternateBarcodes")}>{p.alternateBarcodes.length ? <span className="font-mono">{p.alternateBarcodes.join(", ")}</span> : "—"}</Detail>
              <Detail label={t("catalogue.products.sku")}>{p.sku ?? "—"}</Detail>
              <Detail label={t("catalogue.products.internalCode")}>{p.internalCode ?? "—"}</Detail>
              <Detail label={t("catalogue.products.countryOfOrigin")}>{p.countryOfOrigin ?? "—"}</Detail>
            </Section>

            <Section title={t("catalogue.products.sections.classification")}>
              <Detail label={t("catalogue.products.category")}>{p.category ? localName(p.category, i18n.language) : "—"}</Detail>
              <Detail label={t("catalogue.products.brand")}>{p.brand ? localName(p.brand, i18n.language) : "—"}</Detail>
              <Detail label={t("catalogue.products.manufacturer")}>{p.manufacturer ? localName(p.manufacturer, i18n.language) : "—"}</Detail>
              <Detail label={t("catalogue.products.form")}>{p.form ?? "—"}</Detail>
              <Detail label={t("catalogue.products.dosage")}>{p.dosage ?? "—"}</Detail>
              <Detail label={t("catalogue.products.packaging")}>{p.packaging ?? "—"}</Detail>
              <Detail label={t("catalogue.products.unit")}>{p.unit ? `${localName(p.unit, i18n.language)}${p.unit.symbol ? ` (${p.unit.symbol})` : ""}` : "—"}</Detail>
              <Detail label={t("catalogue.products.packSize")}>{formatQuantity(p.packSize)}</Detail>
            </Section>

            <Section title={t("catalogue.products.sections.pricing")}>
              <Detail label={t("catalogue.products.purchasePrice")}>
                <span className="tabular">{formatMoney(p.purchasePrice, currency)}</span>
              </Detail>
              <Detail label={t("catalogue.products.salePrice")}>
                <span className="tabular font-semibold">{formatMoney(p.salePrice, currency)}</span>
              </Detail>
              <Detail label={t("catalogue.products.discount")}>{formatPercent(p.discountPercent)}</Detail>
              <Detail label={t("catalogue.products.taxRate")}>{p.taxRate ? `${p.taxRate.name} (${formatPercent(p.taxRate.ratePercent)})` : t("catalogue.products.defaultTaxRate")}</Detail>
            </Section>

            <Section title={t("catalogue.products.sections.stock")}>
              <Detail label={t("catalogue.products.minStock")}>{formatQuantity(p.minStock)}</Detail>
              <Detail label={t("catalogue.products.maxStock")}>{formatQuantity(p.maxStock)}</Detail>
              <Detail label={t("catalogue.products.reorderPoint")}>{formatQuantity(p.reorderPoint)}</Detail>
            </Section>

            <Section title={t("catalogue.products.sections.regulatory")}>
              <Detail label={t("catalogue.products.registrationNumber")}>{p.registrationNumber ?? "—"}</Detail>
              <Detail label={t("catalogue.products.regulatoryStatus")}>
                <StatusBadge status={p.regulatoryStatus} />
              </Detail>
              <Detail label={t("catalogue.products.storageCondition")}>{t(`catalogue.storageConditions.${p.storageCondition}`)}</Detail>
              <Detail label={t("catalogue.products.storageTemp")}>{p.storageTempMin != null || p.storageTempMax != null ? `${p.storageTempMin ?? "…"} → ${p.storageTempMax ?? "…"} °C` : "—"}</Detail>
            </Section>

            {p.description ? (
              <Section title={t("catalogue.products.sections.description")} columns={1}>
                <Detail label={t("catalogue.products.description")}>
                  <span className="whitespace-pre-line">{p.description}</span>
                </Detail>
              </Section>
            ) : null}

            <p className="text-ink-400 text-xs">
              {t("catalogue.products.createdAt", { date: formatDateTime(p.createdAt) })} · {t("catalogue.products.updatedAt", { date: formatDateTime(p.updatedAt) })}
            </p>
          </div>
        ) : tab === "stock" ? (
          stock.isLoading ? (
            <TableSkeleton />
          ) : stockMissing || !stock.data ? (
            <EmptyState title={t("catalogue.products.stock.unavailable")} description={stock.isError && !stockMissing ? apiErrorMessage(stock.error, t) : t("catalogue.products.stock.unavailableHint")} />
          ) : (
            <div className="flex flex-col gap-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <StatCard label={t("catalogue.products.stock.totalOnHand")} value={formatQuantity(stock.data.totalOnHand)} caption={p.unit?.symbol ?? undefined} />
                <StatCard label={t("catalogue.products.stock.totalReserved")} value={formatQuantity(stock.data.totalReserved)} tone="warning" />
                <StatCard label={t("catalogue.products.stock.available")} value={formatQuantity(String(Number(stock.data.totalOnHand) - Number(stock.data.totalReserved)))} tone="success" />
              </div>
              <h3 className="text-ink-900 text-sm font-bold">{t("catalogue.products.stock.byWarehouse")}</h3>
              {stock.data.byWarehouse.length === 0 ? (
                <EmptyState title={t("catalogue.products.stock.empty")} />
              ) : (
                <TableShell>
                  <thead>
                    <tr>
                      <Th>{t("catalogue.products.stock.warehouse")}</Th>
                      <Th align="end">{t("catalogue.products.stock.onHand")}</Th>
                      <Th align="end">{t("catalogue.products.stock.reserved")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {stock.data.byWarehouse.map((w) => (
                      <Tr key={w.warehouseId}>
                        <Td className="text-ink-900 font-semibold">{w.warehouseName}</Td>
                        <Td align="end" className="tabular">
                          {formatQuantity(w.quantityOnHand)}
                        </Td>
                        <Td align="end" className="tabular">
                          {formatQuantity(w.quantityReserved)}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
              <h3 className="text-ink-900 text-sm font-bold">{t("catalogue.products.stock.batches")}</h3>
              {stock.data.batches.length === 0 ? (
                <EmptyState title={t("catalogue.products.stock.noBatches")} />
              ) : (
                <TableShell minWidth="48rem">
                  <thead>
                    <tr>
                      <Th>{t("catalogue.products.stock.batchNumber")}</Th>
                      <Th>{t("catalogue.products.stock.expiresAt")}</Th>
                      <Th>{t("common.status")}</Th>
                      <Th align="end">{t("catalogue.products.stock.onHand")}</Th>
                      <Th align="end">{t("catalogue.products.stock.unitCost")}</Th>
                      <Th>{t("catalogue.products.stock.supplier")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {stock.data.batches.map((b) => (
                      <Tr key={b.id}>
                        <Td className="font-mono text-xs">{b.batchNumber}</Td>
                        <Td>{formatDate(b.expiresAt)}</Td>
                        <Td>
                          <StatusBadge status={b.status} />
                        </Td>
                        <Td align="end" className="tabular">
                          {formatQuantity(b.quantityOnHand)}
                        </Td>
                        <Td align="end" className="tabular">
                          {formatMoney(b.unitCost, currency)}
                        </Td>
                        <Td>{b.supplierName ?? "—"}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
            </div>
          )
        ) : !can("audit.view") ? (
          <EmptyState title={t("catalogue.products.history.noAccess")} />
        ) : history.isLoading ? (
          <TableSkeleton />
        ) : (history.data?.data ?? []).length === 0 ? (
          <EmptyState title={t("catalogue.products.history.empty")} />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>{t("catalogue.products.history.when")}</Th>
                <Th>{t("catalogue.products.history.action")}</Th>
                <Th>{t("catalogue.products.history.summary")}</Th>
                <Th>{t("catalogue.products.history.who")}</Th>
              </tr>
            </thead>
            <tbody>
              {(history.data?.data ?? []).map((row) => (
                <Tr key={row.id}>
                  <Td className="tabular text-xs whitespace-nowrap">{formatDateTime(row.createdAt)}</Td>
                  <Td>
                    <Badge tone={row.action === "DELETE" ? "warning" : "info"}>{t(`audit.actions.${row.action}`, { defaultValue: row.action })}</Badge>
                  </Td>
                  <Td>
                    <p>{row.summary ?? "—"}</p>
                    {row.after && Object.keys(row.after).length > 0 && row.action === "UPDATE" ? (
                      <p className="text-ink-500 mt-0.5 text-xs">
                        {Object.entries(row.after)
                          .map(([key, value]) => `${t(`catalogue.products.${key}`, { defaultValue: key })} : ${String(row.before?.[key] ?? "—")} → ${String(value ?? "—")}`)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </Td>
                  <Td className="text-xs">{row.actorLabel ?? "—"}</Td>
                </Tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </TabPanel>

      <ConfirmDialog
        open={statusOpen}
        title={active ? t("catalogue.products.deactivate") : t("catalogue.products.activate")}
        message={active ? t("catalogue.products.deactivateConfirm", { name: p.name }) : t("catalogue.products.activateConfirm", { name: p.name })}
        destructive={active}
        loading={setStatus.isPending}
        onCancel={() => setStatusOpen(false)}
        onConfirm={() => setStatus.mutate(active ? "INACTIVE" : "ACTIVE")}
      />
      <ConfirmDialog
        open={archiveOpen}
        title={t("catalogue.products.archive")}
        message={t("catalogue.products.archiveConfirm", { name: p.name })}
        destructive
        loading={archive.isPending}
        onCancel={() => setArchiveOpen(false)}
        onConfirm={() => archive.mutate()}
      />
    </>
  );
}

/**
 * Le QR d'enregistrement (§43) : servi en SVG par l'API, il encode l'adresse
 * publique de vérification du produit. Copier, ouvrir, télécharger.
 */
function RegistrationQr({ productId, verificationUrl }: { productId: string; verificationUrl: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qr = useQuery({
    queryKey: ["codes", "product", productId, "registration-qr"],
    queryFn: async () => {
      const token = getAccessToken();
      const response = await fetch(`/api/v1/codes/produits/${productId}/enregistrement-qr.svg`, { credentials: "include", headers: token ? { authorization: `Bearer ${token}` } : {} });
      if (!response.ok) throw new Error("qr");
      return response.text();
    },
    retry: false,
    staleTime: Infinity,
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(verificationUrl);
      toast.success(t("catalogue.registrationQr.copied"));
    } catch {
      window.prompt(t("catalogue.registrationQr.link"), verificationUrl);
    }
  };
  const download = () => {
    if (!qr.data) return;
    const url = URL.createObjectURL(new Blob([qr.data], { type: "image/svg+xml" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `qr-enregistrement-${productId}.svg`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className="border-brand-100 bg-brand-50/50 flex flex-wrap items-center gap-5 rounded-xl border p-4">
      <span className="grid size-28 shrink-0 place-items-center rounded-lg border border-ink-200 bg-white p-1.5 [&>svg]:size-full" aria-label={t("catalogue.registrationQr.alt")}>
        {qr.data ? <span className="block size-full [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr.data }} /> : <span className="text-ink-400 text-[10px]">{qr.isLoading ? "…" : t("catalogue.registrationQr.unavailable")}</span>}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-ink-900 flex items-center gap-2 text-sm font-bold">
          <QrCode className="text-brand-600 size-4" aria-hidden />
          {t("catalogue.registrationQr.title")}
        </h3>
        <p className="text-ink-600 mt-1 text-sm">{t("catalogue.registrationQr.hint")}</p>
        <p className="text-ink-500 mt-2 truncate font-mono text-xs" dir="ltr" title={verificationUrl}>{verificationUrl}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={copy}>{t("catalogue.registrationQr.copy")}</Button>
          <Button size="sm" variant="secondary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => window.open(verificationUrl, "_blank", "noopener")}>{t("catalogue.registrationQr.open")}</Button>
          <Button size="sm" variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={download} disabled={!qr.data}>{t("catalogue.registrationQr.download")}</Button>
        </div>
      </div>
    </section>
  );
}

function Section({ title, columns = 3, children }: { title: string; columns?: 1 | 3; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-ink-500 border-ink-100 mb-3 border-b pb-1.5 text-[11px] font-bold tracking-wider uppercase">{title}</h3>
      <dl className={`grid gap-4 ${columns === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}>{children}</dl>
    </section>
  );
}
