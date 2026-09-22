import nodemailer, { type Transporter } from 'nodemailer';
import { env, isTest } from '../config/env';
import { logger } from '../config/logger';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Messages "sent" under test (memory transport) — assertions read them from here. */
export const outbox: Mail[] = [];
export const resetOutbox = () => outbox.splice(0, outbox.length);

let transporter: Transporter | null = null;

const smtp = (): Transporter => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    });
  }
  return transporter;
};

/**
 * Outgoing email (spec App. B SMTP). Three transports:
 *  - memory under test (inspect `outbox`),
 *  - SMTP when SMTP_HOST is configured,
 *  - otherwise a log line so a developer can still complete the flow (e.g. copy the reset link).
 */
export const sendMail = async (mail: Mail): Promise<void> => {
  if (isTest) {
    outbox.push(mail);
    return;
  }
  if (env.SMTP_HOST) {
    await smtp().sendMail({ from: env.EMAIL_FROM, ...mail });
    return;
  }
  logger.warn('SMTP not configured — email not sent', { to: mail.to, subject: mail.subject, text: mail.text });
};
