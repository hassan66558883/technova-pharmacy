import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, Eraser, LocateFixed } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ErrorNotice } from "@/components/ui/Spinner";
import { useToast } from "@/contexts/ToastContext";
import { apiUpload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";
import { formatQuantity } from "@/utils/format";
import type { DeliveryRow } from "./types";

/**
 * Preuve de livraison (§21, §42) : nom du réceptionnaire, signature dessinée
 * sur un canevas exportée en PNG, photo prise avec l'appareil, position GPS
 * et quantités réellement livrées. Tout part en multipart vers `/livrer`.
 */

function SignaturePad({ onChange, label, clearLabel }: { onChange: (hasInk: boolean) => void; label: string; clearLabel: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const start = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    drawing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { x, y } = point(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(event);
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!inked) {
      setInked(true);
      onChange(true);
    }
  };
  const end = () => {
    drawing.current = false;
  };
  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setInked(false);
    onChange(false);
  };

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="field-label">{label}</span>
        <Button variant="ghost" size="sm" icon={<Eraser className="size-4" aria-hidden />} onClick={clear} disabled={!inked}>
          {clearLabel}
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        data-signature
        className="border-ink-300 h-40 w-full touch-none rounded-xl border-2 border-dashed bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
        aria-label={label}
      />
    </div>
  );
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

export function PodModal({ delivery, onClose, onDone }: { delivery: DeliveryRow; onClose: () => void; onDone: (updated: DeliveryRow) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement>(null);
  const [recipient, setRecipient] = useState(delivery.address?.contactName ?? delivery.customer.contactName ?? "");
  const [comment, setComment] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [hasSignature, setHasSignature] = useState(false);
  const [position, setPosition] = useState<{ latitude: string; longitude: string } | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setError(t("deliveries.pod.noGeolocation"));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (result) => {
        setPosition({ latitude: result.coords.latitude.toFixed(6), longitude: result.coords.longitude.toFixed(6) });
        setLocating(false);
      },
      () => {
        setError(t("deliveries.pod.geolocationFailed"));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const submit = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.set("podRecipientName", recipient.trim());
      if (comment.trim()) form.set("podComment", comment.trim());
      if (position) {
        form.set("podLatitude", position.latitude);
        form.set("podLongitude", position.longitude);
      }
      form.set("items", JSON.stringify(delivery.items.map((item) => ({ itemId: item.id, deliveredQuantity: quantities[item.id] ?? item.quantity }))));
      const canvas = rootRef.current?.querySelector<HTMLCanvasElement>("canvas[data-signature]");
      if (hasSignature && canvas) {
        const blob = await canvasBlob(canvas);
        if (blob) form.set("signature", blob, "signature.png");
      }
      if (photo) form.set("photo", photo, photo.name || "photo.jpg");
      return apiUpload<DeliveryRow>(`/livraisons/${delivery.id}/livrer`, form);
    },
    onSuccess: (updated) => {
      toast.success(t(updated.status === "DELIVERED" ? "deliveries.pod.delivered" : "deliveries.pod.partiallyDelivered", { number: updated.number }));
      void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onDone(updated);
    },
    onError: (err) => setError(apiErrorMessage(err, t)),
  });

  const partial = delivery.items.some((item) => quantities[item.id] !== undefined && Number(quantities[item.id]) < Number(item.quantity));
  const valid = recipient.trim().length >= 2 && delivery.items.every((item) => {
    const value = quantities[item.id];
    return value === undefined || (Number(value) >= 0 && Number(value) <= Number(item.quantity));
  });

  return (
    <Modal
      open
      title={t("deliveries.pod.title", { number: delivery.number })}
      description={delivery.customer.name}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button loading={submit.isPending} disabled={!valid} onClick={() => { setError(null); submit.mutate(); }}>
            {partial ? t("deliveries.pod.confirmPartial") : t("deliveries.pod.confirm")}
          </Button>
        </>
      }
    >
      <div ref={rootRef} className="flex flex-col gap-4">
        <Input label={t("deliveries.pod.recipient")} value={recipient} onChange={(e) => setRecipient(e.target.value)} required autoFocus />

        <div className="border-ink-200/70 overflow-hidden rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-ink-500 text-xs">
              <tr>
                <th className="px-3 py-2 text-start font-semibold">{t("deliveries.common.product")}</th>
                <th className="px-3 py-2 text-end font-semibold">{t("deliveries.pod.shipped")}</th>
                <th className="px-3 py-2 text-end font-semibold">{t("deliveries.pod.delivered")}</th>
              </tr>
            </thead>
            <tbody className="divide-ink-100 divide-y">
              {delivery.items.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2">
                    <p className="text-ink-900 font-medium">{item.productName}</p>
                    <p className="text-ink-500 text-xs">
                      {t("deliveries.common.batch")} {item.batchNumber}
                    </p>
                  </td>
                  <td className="tabular px-3 py-2 text-end">{formatQuantity(item.quantity)}</td>
                  <td className="px-3 py-2 text-end">
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max={item.quantity}
                      step="0.001"
                      value={quantities[item.id] ?? item.quantity}
                      onChange={(e) => setQuantities((c) => ({ ...c, [item.id]: e.target.value }))}
                      className="border-ink-200 bg-surface w-24 rounded-lg border px-2 py-1.5 text-end text-sm"
                      aria-label={t("deliveries.pod.delivered")}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {partial ? <p className="text-warn-700 text-xs">{t("deliveries.pod.partialHint")}</p> : null}

        <SignaturePad label={t("deliveries.pod.signature")} clearLabel={t("deliveries.pod.clearSignature")} onChange={setHasSignature} />

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="field-label">{t("deliveries.pod.photo")}</span>
            <label className="border-ink-300 hover:bg-ink-50 flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed text-sm">
              <Camera className="size-4" aria-hidden />
              <span className="truncate">{photo ? photo.name : t("deliveries.pod.takePhoto")}</span>
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <div>
            <span className="field-label">{t("deliveries.pod.position")}</span>
            <Button variant="secondary" className="h-11 w-full" loading={locating} icon={<LocateFixed className="size-4" aria-hidden />} onClick={locate}>
              {position ? `${position.latitude}, ${position.longitude}` : t("deliveries.pod.locate")}
            </Button>
          </div>
        </div>

        <Textarea label={t("deliveries.pod.comment")} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} />
        {error ? <ErrorNotice message={error} /> : null}
      </div>
    </Modal>
  );
}
