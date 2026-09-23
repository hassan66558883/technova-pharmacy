import { Injectable } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../../config/env.js";
import { logger } from "../../core/logger.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Courriel sortant. Sans SMTP configuré, les messages sont journalisés au lieu
 * d'être envoyés : un poste de développement ou une installation sans serveur
 * de courriel ne doit pas échouer sur une notification.
 */
@Injectable()
export class MailService {
  private transporter: Transporter | null = null;

  private transport(): Transporter | null {
    if (!env.mailEnabled) return null;
    this.transporter ??= nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
    return this.transporter;
  }

  /** Renvoie true si le message a été remis au serveur SMTP. */
  async send(message: MailMessage): Promise<boolean> {
    const transport = this.transport();
    if (!transport) {
      logger.info({ to: message.to, subject: message.subject }, "courriel non envoyé (SMTP non configuré)");
      return false;
    }
    try {
      await transport.sendMail({ from: env.MAIL_FROM, ...message });
      return true;
    } catch (error) {
      logger.error({ err: error, to: message.to }, "échec d'envoi du courriel");
      return false;
    }
  }
}
