import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

/**
 * Chiffrement au repos des secrets que l'application doit relire (secrets TOTP).
 * AES-256-GCM : confidentialité et intégrité ; un secret altéré ne se déchiffre pas.
 */

function key(): Buffer {
  const raw = Buffer.from(env.APP_ENCRYPTION_KEY, "base64");
  if (raw.length === 32) return raw;
  // Une clé de développement lisible est étirée à 32 octets ; en production la
  // configuration exige une vraie clé (voir env.ts).
  return Buffer.from(env.APP_ENCRYPTION_KEY.padEnd(32, "0").slice(0, 32), "utf8");
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${encrypted.toString("base64url")}.${tag.toString("base64url")}`;
}

export function decryptSecret(payload: string): string {
  const [ivB64, dataB64, tagB64] = payload.split(".");
  if (!ivB64 || !dataB64 || !tagB64) throw new Error("Secret chiffré mal formé");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}
