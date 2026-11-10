import nodemailer, { type Transporter } from 'nodemailer';
import { env, isTest } from '../config/env';
import { logEvent } from './log/events';
import { timedCall } from './log/outbound';
import { resolveVettedAddress } from './http-guard';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** 027: the clinic's display name on the platform's own sender (`Al Noor <noreply@…>`). */
  fromName?: string;
  replyTo?: string;
  /**
   * 029 (FR-015, R13): which template this is (`reset`, `welcome`, `invite`, `factor_<x>`, `limit_<level>`, …) —
   * never the address, subject or text. Required so the "SMTP not configured" fallback and the outbound-call line
   * can describe the mail without echoing its content.
   */
  kind: string;
}

/** 027: a clinic's own SMTP account — used instead of the platform's. */
export interface TenantSmtp {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
}

/** Messages "sent" under test (memory transport) — assertions read them from here. */
export const outbox: Mail[] = [];
export const resetOutbox = () => outbox.splice(0, outbox.length);

/**
 * 029 (T033, dev-output/patient-guard tests): lets a test exercise the real "SMTP not configured" branch instead of
 * the memory transport — never set outside a test.
 */
let forceReal = false;
export const __forceRealMailerForTest = (value: boolean): void => {
  forceReal = value;
};

/**
 * E1 (audit C6-10): port 465 is implicit TLS; on any other port the connection must upgrade with STARTTLS (`requireTLS`) - a server that does not
 * offer it (or a middlebox that strips it) must fail the send instead of receiving the SMTP password and the patient's e-mail in clear.
 */
export const smtpSecurity = (port: number, requireTls = true): { secure: boolean; requireTLS?: boolean } =>
  port === 465 ? { secure: true } : { secure: false, ...(requireTls ? { requireTLS: true } : {}) };

let transporter: Transporter | null = null;

const smtp = (): Transporter => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      ...smtpSecurity(env.SMTP_PORT, env.SMTP_REQUIRE_TLS),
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
 * Resolves with the SMTP Message-ID when one was sent (023: kept as the message's provider id).
 */
/**
 * C7-26 (audit 2026-10-25): in production without `SMTP_HOST` the platform's own e-mails (password resets, invitations, sign-up verification) are dropped
 * and only `mail.not_configured` is logged. Returns the boot warning, or null when mail can go out. A clinic's own SMTP settings do not cover these.
 */
export const platformMailWarning = (config: { production: boolean; smtpHost?: string }): string | null =>
  config.production && !config.smtpHost
    ? 'SMTP_HOST is not set in production: password reset, invitation and sign-up verification e-mails are dropped (alert obs-mail-not-configured)'
    : null;

export const sendMail = async (mail: Mail, tenant?: TenantSmtp): Promise<string | undefined> => {
  if (isTest && !forceReal) {
    outbox.push(tenant ? { ...mail, via: tenant.host } as Mail : mail);
    return undefined;
  }
  const { fromName, replyTo, kind, ...rest } = mail;
  if (tenant) {
    return timedCall('smtp', 'send', async () => {
      const address = await resolveVettedAddress(tenant.host); // C3-06: pinned to a vetted public address; the name stays for TLS
      const transport = nodemailer.createTransport({ host: address, port: tenant.port, ...smtpSecurity(tenant.port), tls: { servername: tenant.host }, auth: tenant.user ? { user: tenant.user, pass: tenant.password } : undefined });
      const info = await transport.sendMail({ from: tenant.from, ...(replyTo ? { replyTo } : {}), ...rest });
      return typeof info?.messageId === 'string' ? info.messageId : undefined;
    });
  }
  if (env.SMTP_HOST) {
    return timedCall('smtp', 'send', async () => {
      const from = fromName ? { name: fromName, address: env.EMAIL_FROM.replace(/^.*<|>$/g, '') } : env.EMAIL_FROM;
      const info = await smtp().sendMail({ from, ...(replyTo ? { replyTo } : {}), ...rest });
      return typeof info?.messageId === 'string' ? info.messageId : undefined;
    });
  }
  // 029 (FR-015): reproduces the 2026-10-18 leak (a reset e-mail's link reaching the log) — never the address,
  // subject or text, only which template it was and how long the text is.
  logEvent('mail.not_configured', { kind, length: mail.text.length });
  return undefined;
};
