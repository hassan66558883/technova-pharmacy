import { Camera, Keyboard, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { ErrorNotice } from "@/components/ui/Spinner";

/**
 * Scan de codes-barres et QR (§43).
 *
 * Quand le navigateur expose `BarcodeDetector`, la caméra arrière suffit :
 * aucune bibliothèque, aucun téléchargement. Partout ailleurs — et c'est le cas
 * de bien des téléphones du terrain — la saisie manuelle prend le relais. Elle
 * n'est pas un repli honteux : un magasinier qui tape un code doit arriver au
 * même endroit qu'un magasinier qui le scanne.
 */

export const SCAN_FORMATS = ["ean_13", "ean_8", "code_128", "qr_code", "code_39", "upc_a", "upc_e", "itf"] as const;

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string; format: string }>>;
}
type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

/** Le détecteur du navigateur, si ce navigateur en a un. */
export function barcodeDetectorSupported(): boolean {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
}

export interface BarcodeScannerProps {
  /** Appelé avec le contenu lu (code-barres brut ou charge utile d'un QR). */
  onDetected: (value: string) => void;
  /** Ferme la caméra après la première lecture. Par défaut : oui. */
  once?: boolean;
  /** Ouvrir la caméra dès l'affichage, sans attendre un clic. */
  autoStart?: boolean;
  className?: string;
}

export function BarcodeScanner({ onDetected, once = true, autoStart = false, className = "" }: BarcodeScannerProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<number | null>(null);
  const supported = barcodeDetectorSupported();

  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState(!supported);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const stop = () => {
    if (loopRef.current !== null) {
      cancelAnimationFrame(loopRef.current);
      loopRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  };

  // La caméra s'éteint dès que le composant disparaît : une pastille verte qui
  // reste allumée après la fermeture d'un écran est un défaut, pas un détail.
  useEffect(() => stop, []);

  const start = async () => {
    setError(null);
    if (!supported) {
      setManual(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      streamRef.current = stream;
      setScanning(true);
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();

      const Detector = (window as unknown as { BarcodeDetector: BarcodeDetectorConstructor }).BarcodeDetector;
      const detector = new Detector({ formats: [...SCAN_FORMATS] });
      let lastValue = "";
      let lastAt = 0;

      const tick = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const found = await detector.detect(videoRef.current);
          const value = found[0]?.rawValue?.trim();
          // Le même code lu trente fois par seconde ne vaut qu'une lecture.
          if (value && (value !== lastValue || Date.now() - lastAt > 2000)) {
            lastValue = value;
            lastAt = Date.now();
            onDetected(value);
            if (once) {
              stop();
              return;
            }
          }
        } catch {
          /* une image illisible n'est pas une erreur : on réessaie à la suivante */
        }
        loopRef.current = requestAnimationFrame(() => void tick());
      };
      loopRef.current = requestAnimationFrame(() => void tick());
    } catch {
      setError(t("scan.errors.cameraDenied"));
      setScanning(false);
      setManual(true);
    }
  };

  // Un seul démarrage automatique, au montage : start() ouvre la caméra (système externe)
  // et ne met à jour l'état qu'en réponse à ce que le navigateur accorde ou refuse.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (autoStart && supported) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitManual = () => {
    const value = code.trim();
    if (!value) return;
    onDetected(value);
    setCode("");
  };

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {supported ? (
        <div className={`relative overflow-hidden rounded-xl bg-ink-900 ${scanning ? "aspect-[4/3]" : "hidden"}`}>
          <video ref={videoRef} playsInline muted className="size-full object-cover" aria-label={t("scan.cameraLabel")} />
          <span className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-brand-400/80" aria-hidden />
          <span className="pointer-events-none absolute inset-6 rounded-lg border-2 border-white/60" aria-hidden />
        </div>
      ) : null}

      {error ? <ErrorNotice message={error} /> : null}

      <div className="flex flex-wrap gap-2">
        {supported && !scanning ? (
          <Button icon={<Camera className="size-4" aria-hidden />} onClick={() => void start()}>
            {t("scan.startCamera")}
          </Button>
        ) : null}
        {scanning ? (
          <Button variant="secondary" onClick={stop}>
            {t("scan.stopCamera")}
          </Button>
        ) : null}
        <Button variant={manual ? "secondary" : "ghost"} icon={<Keyboard className="size-4" aria-hidden />} onClick={() => setManual((value) => !value)}>
          {t("scan.manualEntry")}
        </Button>
      </div>

      {!supported && !manual ? <p className="text-ink-500 text-xs">{t("scan.notSupported")}</p> : null}

      {manual ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submitManual();
          }}
        >
          <Input
            label={t("scan.codeLabel")}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder={t("scan.codePlaceholder")}
            autoComplete="off"
            inputMode="text"
            wrapperClassName="min-w-48 flex-1"
          />
          <Button type="submit" icon={<ScanLine className="size-4" aria-hidden />} disabled={!code.trim()}>
            {t("scan.lookup")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/**
 * Ce qu'un code lu désigne. Le QR d'une livraison est une URL de vérification
 * (`/verification/<jeton>`) ; les QR internes portent un préfixe `technova:`.
 * Tout le reste est un code-barres produit.
 */
export type ScanTarget =
  | { kind: "product"; code: string }
  | { kind: "batch"; id: string }
  | { kind: "delivery"; qrToken: string }
  | { kind: "unknown"; value: string };

export function interpretScan(value: string): ScanTarget {
  const raw = value.trim();
  if (raw.startsWith("technova:product:")) return { kind: "product", code: raw.slice("technova:product:".length) };
  if (raw.startsWith("technova:batch:")) return { kind: "batch", id: raw.slice("technova:batch:".length) };
  const verification = /\/verification\/([0-9a-f-]{36})/i.exec(raw);
  if (verification) return { kind: "delivery", qrToken: verification[1]! };
  if (/^[0-9a-f-]{36}$/i.test(raw)) return { kind: "delivery", qrToken: raw };
  if (raw.length > 0) return { kind: "product", code: raw };
  return { kind: "unknown", value: raw };
}
