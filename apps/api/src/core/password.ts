import bcrypt from "bcryptjs";
import { env } from "../config/env.js";

/** Les mots de passe ne sont jamais stockés, journalisés ni comparés en clair (§31). */

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Travail constant même si le compte n'existe pas : le temps de réponse ne révèle rien. */
const DUMMY_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEe.6UzMDM.H6dfI/f/IKcEeO4T8jwqZK9K";

export async function burnPasswordTime(): Promise<void> {
  await bcrypt.compare("not-a-real-password", DUMMY_HASH).catch(() => false);
}
