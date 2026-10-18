import { sendMail, type TenantSmtp } from '../mailer';
import { PermanentChannelError, TemporaryChannelError, errorText, type ChannelDriver } from './types';

interface SmtpError {
  message?: string;
  /** nodemailer: the SMTP reply code (4xx transient, 5xx permanent). */
  responseCode?: number;
  /** nodemailer: e.g. `EENVELOPE` (bad address), `ECONNECTION`, `ETIMEDOUT`. */
  code?: string;
}

/** Errors no retry can fix: a refused address or envelope, a failed login, a message the server will not take. */
const PERMANENT_CODES = new Set(['EENVELOPE', 'EAUTH', 'EMESSAGE']);

/**
 * 023 research R3 (MVP v1.18 §13 rule 21): patient e-mail through the existing mailer (`shared/mailer.ts`, the SMTP
 * settings of App. B). An SMTP 5xx reply or a refused envelope is permanent; connection problems and 4xx replies are
 * temporary.
 */
export interface SmtpDriverOptions {
  tenant?: TenantSmtp;
  fromName?: string;
  replyTo?: string;
}

export const smtpEmailDriver = (options: SmtpDriverOptions = {}): ChannelDriver => ({
  channel: 'email',
  mode: 'smtp',
  async send(message) {
    try {
      const id = await sendMail({ to: message.recipient, subject: message.subject ?? '', text: message.body, fromName: options.fromName, replyTo: options.replyTo, kind: 'patient_message' }, options.tenant);
      return id ? { provider_message_id: id } : {};
    } catch (err) {
      const e = err as SmtpError;
      const text = errorText([`SMTP ${e.responseCode ?? e.code ?? ''}`.trim(), e.message].filter(Boolean).join(': '));
      const permanent = (e.responseCode !== undefined && e.responseCode >= 500) || (e.code !== undefined && PERMANENT_CODES.has(e.code));
      if (permanent) throw new PermanentChannelError(text, e.responseCode ?? e.code);
      throw new TemporaryChannelError(text, e.responseCode ?? e.code);
    }
  },
});
