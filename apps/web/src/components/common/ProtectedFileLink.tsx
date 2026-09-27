import { ExternalLink, Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/ToastContext";
import { apiDownload } from "@/services/api";
import { apiErrorMessage } from "@/services/errors";

/**
 * Un fichier privé (justificatif, document fournisseur) : il n'a pas de lien
 * public, l'API le sert à qui a le droit de le voir. Le jeton est en mémoire,
 * donc le fichier est récupéré puis remis au navigateur.
 */
export function ProtectedFileLink({ path, fileName, storedUrl, children }: { path: string; fileName: string; storedUrl: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const extension = /\.([a-z0-9]{2,5})$/i.exec(storedUrl)?.[1] ?? "pdf";
  const safeName = `${fileName.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "document"}.${extension}`;

  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await apiDownload(path, safeName);
        } catch (error) {
          toast.error(apiErrorMessage(error, t));
        } finally {
          setBusy(false);
        }
      }}
      className="text-brand-700 inline-flex items-center gap-1 text-sm font-semibold hover:underline disabled:opacity-60"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ExternalLink className="size-3.5" aria-hidden />}
      {children ?? t("common.open")}
    </button>
  );
}
