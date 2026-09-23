import { openingStockSchema } from "@medpharma/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ProductPicker, type ProductOption } from "@/components/pickers/ProductPicker";
import { WarehousePicker } from "@/components/pickers/WarehousePicker";
import { Button, IconButton } from "@/components/ui/Button";
import { SectionCard } from "@/components/ui/Cards";
import { Input, Textarea } from "@/components/ui/Field";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useToast } from "@/contexts/ToastContext";
import { api } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatMoney } from "@/utils/format";

interface Line {
  key: number;
  product: ProductOption | null;
  warehouseId: string;
  batchNumber: string;
  expiresAt: string;
  manufacturedAt: string;
  quantity: string;
  unitCost: string;
}

let nextKey = 1;
const emptyLine = (warehouseId = ""): Line => ({ key: nextKey++, product: null, warehouseId, batchNumber: "", expiresAt: "", manufacturedAt: "", quantity: "", unitCost: "" });

/** Saisie du stock initial (§17) : un lot libéré et un mouvement OPENING_STOCK par ligne, en une seule transaction. */
export function OpeningStockPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const update = (key: number, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const submit = useMutation({
    mutationFn: (body: unknown) => api<{ lines: unknown[]; totalValue: string }>("/stocks/stock-initial", { method: "POST", body }),
    onSuccess: (result) => {
      toast.success(t("stock.opening.success", { count: result.lines.length, value: formatMoney(result.totalValue) }));
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      navigate("/stocks");
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const onSubmit = () => {
    setError(null);
    const payload = {
      notes: notes.trim() || null,
      lines: lines.map((line) => ({
        productId: line.product?.id ?? "",
        warehouseId: line.warehouseId,
        batchNumber: line.batchNumber,
        expiresAt: line.expiresAt,
        manufacturedAt: line.manufacturedAt || null,
        quantity: line.quantity,
        unitCost: line.unitCost || (line.product?.purchasePrice ?? "0.00"),
      })),
    };
    const parsed = openingStockSchema.safeParse(payload);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const lineIndex = typeof first?.path[1] === "number" ? first.path[1] + 1 : null;
      setError(lineIndex ? t("stock.opening.lineInvalid", { line: lineIndex, message: first?.message ?? "" }) : (first?.message ?? t("errors.validation")));
      return;
    }
    submit.mutate(parsed.data);
  };

  return (
    <>
      <PageHeader title={t("stock.opening.title")} subtitle={t("stock.opening.subtitle")} />
      <div className="flex flex-col gap-4">
        {lines.map((line, index) => (
          <SectionCard
            key={line.key}
            title={t("stock.opening.line", { index: index + 1 })}
            bodyClassName="p-5"
            actions={lines.length > 1 ? <IconButton label={t("stock.opening.removeLine")} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))} /> : undefined}
          >
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <ProductPicker label={t("stock.common.product")} value={line.product} onChange={(product) => update(line.key, { product, unitCost: line.unitCost || (product?.purchasePrice ?? "") })} required wrapperClassName="xl:col-span-2" />
              <WarehousePicker label={t("stock.common.warehouse")} value={line.warehouseId} onChange={(warehouseId) => update(line.key, { warehouseId })} required wrapperClassName="xl:col-span-2" />
              <Input label={t("stock.common.batchNumber")} value={line.batchNumber} onChange={(e) => update(line.key, { batchNumber: e.target.value })} required />
              <Input type="date" label={t("stock.common.expiresAt")} value={line.expiresAt} onChange={(e) => update(line.key, { expiresAt: e.target.value })} required />
              <Input type="date" label={t("stock.common.manufacturedAt")} value={line.manufacturedAt} onChange={(e) => update(line.key, { manufacturedAt: e.target.value })} />
              <Input type="number" inputMode="decimal" min="0" step="0.001" label={t("stock.common.quantity")} value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value })} required />
              <Input type="number" inputMode="decimal" min="0" step="0.01" label={t("stock.common.unitCost")} value={line.unitCost} onChange={(e) => update(line.key, { unitCost: e.target.value })} required />
            </div>
          </SectionCard>
        ))}
        <div>
          <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setLines((current) => [...current, emptyLine(current.at(-1)?.warehouseId)])}>
            {t("stock.opening.addLine")}
          </Button>
        </div>
        <SectionCard title={t("stock.common.notes")} bodyClassName="p-5">
          <Textarea label={t("stock.common.notes")} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </SectionCard>
        {error ? <ErrorNotice message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate("/stocks")}>{t("common.cancel")}</Button>
          <Button icon={<Save className="size-4" aria-hidden />} loading={submit.isPending} onClick={onSubmit}>
            {t("stock.opening.submit")}
          </Button>
        </div>
      </div>
    </>
  );
}
