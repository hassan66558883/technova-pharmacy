import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Response } from "express";
import { env } from "../config/env.js";
import { NotFoundError, ValidationError } from "./errors.js";

/**
 * Stockage des fichiers téléversés (§31 : validation des fichiers).
 *
 * Le type déclaré par le client n'est pas cru : les premiers octets sont
 * vérifiés contre les signatures connues. Le nom d'origine n'est jamais réutilisé
 * sur disque. Les fichiers sont servis depuis /api/v1/files/<dossier>/<nom>.
 */

const SIGNATURES: Array<{ mime: string; test: (b: Buffer) => boolean }> = [
  { mime: "image/png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/webp", test: (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP" },
  { mime: "image/svg+xml", test: (b) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.subarray(0, 512).toString("utf8")) },
  { mime: "application/pdf", test: (b) => b.subarray(0, 5).toString("ascii") === "%PDF-" },
  { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", test: (b) => b[0] === 0x50 && b[1] === 0x4b },
  { mime: "text/csv", test: (b) => !b.subarray(0, 512).includes(0) },
];

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv",
};

export function detectMime(buffer: Buffer): string | null {
  for (const s of SIGNATURES) if (s.test(buffer)) return s.mime;
  return null;
}

export async function storeUpload(
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  options: { folder: string; allowed: string[]; maxBytes?: number },
): Promise<string> {
  if (file.size > (options.maxBytes ?? 10 * 1024 * 1024)) {
    throw new ValidationError("Fichier trop volumineux", [{ path: "body.file", message: "Taille maximale dépassée" }]);
  }
  const detected = detectMime(file.buffer);
  if (!detected || !options.allowed.includes(detected)) {
    throw new ValidationError("Type de fichier refusé", [{ path: "body.file", message: `Types acceptés : ${options.allowed.join(", ")}` }]);
  }
  if (detected === "image/svg+xml" && /<script|on\w+\s*=|javascript:/i.test(file.buffer.toString("utf8"))) {
    throw new ValidationError("SVG refusé : contenu actif détecté", [{ path: "body.file", message: "SVG avec script" }]);
  }
  const folder = options.folder.replace(/[^a-z0-9_-]/gi, "");
  const dir = path.resolve(env.UPLOAD_DIR, folder);
  await mkdir(dir, { recursive: true });
  const name = `${randomUUID()}.${EXTENSIONS[detected] ?? "bin"}`;
  await writeFile(path.join(dir, name), file.buffer);
  return `/api/v1/files/${folder}/${name}`;
}

export function uploadPath(folder: string, name: string): string | null {
  if (!/^[a-z0-9_-]+$/i.test(folder) || !/^[a-f0-9-]{36}\.[a-z0-9]{2,5}$/i.test(name)) return null;
  return path.resolve(env.UPLOAD_DIR, folder, name);
}

/**
 * Dossiers servis sans session : l'identité visuelle (logos) et les photos de
 * produits, qui s'affichent dans des balises <img>. Les justificatifs de
 * dépenses et les documents fournisseurs, eux, ne sortent que par une route
 * authentifiée qui vérifie la permission et la pharmacie propriétaire.
 */
export const PUBLIC_UPLOAD_FOLDERS: ReadonlySet<string> = new Set(["logos", "products"]);

/**
 * Envoie un fichier téléversé avec des en-têtes défensifs : jamais interprété
 * comme autre chose que son type (nosniff), et une CSP bac à sable — un SVG
 * ouvert directement ne peut exécuter aucun script sur le domaine de l'application.
 */
export function sendStoredFile(res: Response, url: string | null | undefined, downloadName?: string): void {
  const match = url ? /^\/api\/v1\/files\/([a-z0-9_-]+)\/([^/]+)$/i.exec(url) : null;
  const full = match ? uploadPath(match[1]!, match[2]!) : null;
  if (!full) throw new NotFoundError("Fichier");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (downloadName) res.attachment(downloadName);
  res.sendFile(full, (error) => {
    if (error && !res.headersSent) res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Fichier introuvable" } });
  });
}
