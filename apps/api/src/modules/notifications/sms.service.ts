import { Injectable } from "@nestjs/common";
import { env } from "../../config/env.js";
import { logger } from "../../core/logger.js";

/**
 * SMS sortant. Le fournisseur n'est pas codé en dur (§32) : l'adaptateur
 * générique poste un JSON {to, message} sur SMS_API_URL avec une clé porteuse.
 * Un fournisseur avec un autre contrat se branche ici sans toucher au reste.
 */
@Injectable()
export class SmsService {
  async send(to: string, message: string): Promise<boolean> {
    if (!env.smsEnabled) {
      logger.info({ to }, "SMS non envoyé (fournisseur non configuré)");
      return false;
    }
    try {
      const response = await fetch(env.SMS_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env.SMS_API_KEY}` },
        body: JSON.stringify({ to, message, provider: env.SMS_PROVIDER }),
      });
      if (!response.ok) {
        logger.error({ to, status: response.status }, "le fournisseur SMS a refusé l'envoi");
        return false;
      }
      return true;
    } catch (error) {
      logger.error({ err: error, to }, "échec d'envoi du SMS");
      return false;
    }
  }
}
