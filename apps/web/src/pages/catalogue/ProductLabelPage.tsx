import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { TableSkeleton } from "@/components/ui/Cards";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useAuth } from "@/contexts/AuthContext";
import { api, getAccessToken } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { encodeCode128B } from "@/utils/barcode";
import { formatMoney } from "@/utils/format";
import { localName, type ProductRow } from "./shared";

/**
 * L'étiquette produit imprimable (§43) : nom, code, code-barres Code 128 et QR.
 *
 * Le code-barres est dessiné ici, en SVG, à partir du même encodeur que les
 * étiquettes d'emplacement ; le QR vient du serveur (`/codes/produits/:id/qr.svg`)
 * parce que c'est lui qui décide de ce que le symbole contient.
 */

const MODULE = 1.5;
const BAR_HEIGHT = 40;

function Barcode({ value }: { value: string }) {
  const encoded = useMemo(() => {
    try {
      return encodeCode128B(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!encoded) return null;
  return (
    <svg
      viewBox={`0 0 ${encoded.width * MODULE} ${BAR_HEIGHT}`}
      width="100%"
      height={BAR_HEIGHT}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="crispEdges"
      role="img"
      aria-label={value}
      className="block fill-black"
    >
      {encoded.bars.map((bar, index) => (
        <rect key={index} x={bar.x * MODULE} y={0} width={bar.width * MODULE} height={BAR_HEIGHT} />
      ))}
    </svg>
  );
}

/** Le QR est servi en SVG par l'API ; il est chargé une fois puis inséré tel quel. */
function ProductQr({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const qr = useQuery({
    queryKey: ["codes", "product", productId, "qr"],
    queryFn: async () => {
      const token = getAccessToken();
      const response = await fetch(`/api/v1/codes/produits/${productId}/qr.svg`, {
        credentials: "include",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error("qr");
      return response.text();
    },
    retry: false,
    staleTime: Infinity,
  });
  if (!qr.data) return <span className="grid size-20 place-items-center text-[9px] text-ink-400">{t("catalogue.label.qrUnavailable")}</span>;
  return <span className="block size-20 [&>svg]:size-full" aria-label={t("catalogue.label.qrAlt")} dangerouslySetInnerHTML={{ __html: qr.data }} />;
}

export function ProductLabelPage() {
  const { t, i18n } = useTranslation();
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const currency = user?.tenantCurrency ?? "XAF";
  const [copies, setCopies] = useState(1);

  const product = useQuery({ queryKey: ["products", id], queryFn: () => api<ProductRow>(`/produits/${id}`) });

  if (product.isLoading) return <TableSkeleton rows={4} columns={2} />;
  if (product.isError || !product.data) return <ErrorNotice message={apiErrorMessage(product.error, t)} />;

  const p = product.data;
  const barcodeValue = p.barcode ?? p.internalCode ?? p.code;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <Button variant="secondary" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => navigate(`/produits/${id}`)}>
          {t("common.back")}
        </Button>
        <div className="flex flex-wrap items-end gap-2">
          <Input
            type="number"
            min={1}
            max={40}
            label={t("catalogue.label.copies")}
            value={String(copies)}
            onChange={(event) => setCopies(Math.min(40, Math.max(1, Number(event.target.value) || 1)))}
            wrapperClassName="w-28"
          />
          <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
            {t("catalogue.label.print")}
          </Button>
        </div>
      </div>

      <div className="paper border-ink-200 rounded-lg border bg-white p-4 text-black print:border-0 print:p-0" dir={i18n.dir()}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: copies }).map((_, index) => (
            <article key={index} className="flex break-inside-avoid flex-col gap-1.5 rounded border border-black/25 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] leading-tight font-bold">{localName(p, i18n.language)}</p>
                  <p className="text-[10px] text-black/60">{[p.dosage, p.form, p.packaging].filter(Boolean).join(" · ") || "—"}</p>
                </div>
                <ProductQr productId={p.id} />
              </div>
              <Barcode value={barcodeValue} />
              <p className="text-center font-mono text-[10px] tracking-wider">{barcodeValue}</p>
              <div className="flex items-baseline justify-between text-[10px]">
                <span className="font-mono text-black/70">{p.code}</span>
                <span className="text-[12px] font-bold">{formatMoney(p.salePrice, currency)}</span>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
