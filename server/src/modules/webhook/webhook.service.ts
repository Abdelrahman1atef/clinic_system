import { timingSafeEqual } from 'crypto';
import type { MessageStatus } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { forbidden, notFound } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import { errorText } from '../../shared/channels';
import { recordWebhookError } from '../../shared/platform-errors';
import { canMove } from '../../shared/message-status';
import { emitMessageFailure } from '../../shared/message-events';
import { personRef } from '../../shared/person';
import { isStopButton, isStopReply } from '../../shared/marketing';
import * as messageService from '../message/message.service';
import { FAIL } from '../message/message.constants';
import * as consentService from '../consent/consent.service';
import * as channelService from '../channel/channel.service';
import * as webhookRepository from './webhook.repository';
import {
  CHALLENGE_MAX, INCOMING_TYPES, PROVIDER_ID_MAX, REPORT_STATUSES, VERIFY_MODE, type IncomingType, type ReportStatus,
} from './webhook.constants';

/**
 * 023 US8 (MVP v1.18 §13 rule 22, FR-034, research R13): WhatsApp delivery and read receipts. Public routes (no JWT —
 * constitution 1.1.0 VII exception), answered only when the WhatsApp provider is Meta's Cloud API (404 otherwise, as an
 * unknown route). The verification handshake echoes the challenge when the verify token matches; a report — signed,
 * checked by the validator — is walked for `entry[].changes[].value.statuses[]`, each matched by `provider_message_id`
 * and applied through the message state machine (`canMove`): sent → delivered → read with the report's time, a later
 * `failed` with the provider's reason; a report older than the message's status (read before delivered) changes nothing
 * (§21 Communication #12); an id that is not ours is ignored. Reports are not audited (the message row is the trail —
 * research R14); a manual message the provider reports failed is told to its sender like a send failure (rule 23 (b)).
 * 024 (MVP v1.19 §14 rule 20, research R16): the same signed payload's incoming messages (`value.messages[]`) are read
 * too — a stop reply (text, template button or interactive reply) switches marketing consent off for the patients of
 * that number (`consentService.optOutByWhatsApp`); anything else a patient writes is ignored.
 */

/**
 * 404 (as an unknown route) unless a Meta app can sign for this address — the platform shared number
 * (`WHATSAPP_PROVIDER=meta`) or, 044 (audit MSG-02), the platform's Meta app of Embedded Signup (`META_APP_SECRET`), whose
 * numbers post here. Read at call time, so a test may switch it.
 */
export const assertEnabled = (): void => {
  if (env.WHATSAPP_PROVIDER !== 'meta' && !env.META_APP_SECRET) throw notFound('errors.route_not_found');
};

/** The handshake of a manually connected number: its endpoint token is also its verify token. */
export const verifyTenant = async (endpointToken: string, v: Verification): Promise<string> => {
  const setting = await channelService.settingByEndpointToken(endpointToken);
  const echo = typeof v.challenge === 'string' && v.challenge.length > 0 && v.challenge.length <= CHALLENGE_MAX;
  if (!setting) throw notFound('errors.route_not_found');
  if (v.mode !== VERIFY_MODE || !sameSecret(v.token, endpointToken) || !echo) throw forbidden('webhook.verification_failed');
  return v.challenge as string;
};

const sameSecret = (given: unknown, expected: string | undefined): boolean => {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

export interface Verification {
  mode: unknown;
  token: unknown;
  challenge: unknown;
}

/**
 * `GET /webhooks/whatsapp`: the challenge to echo (as plain text) when the handshake is Meta's; 403 otherwise. The token is
 * the platform Meta app's (`META_WEBHOOK_VERIFY_TOKEN`, 044) or the platform shared number's (`WHATSAPP_VERIFY_TOKEN`).
 */
export const verify = ({ mode, token, challenge }: Verification): string => {
  const echo = typeof challenge === 'string' && challenge.length > 0 && challenge.length <= CHALLENGE_MAX;
  const known = sameSecret(token, env.META_WEBHOOK_VERIFY_TOKEN) || sameSecret(token, env.WHATSAPP_VERIFY_TOKEN);
  if (mode !== VERIFY_MODE || !known || !echo) throw forbidden('webhook.verification_failed');
  return challenge as string;
};

/** One status report of the payload. */
export interface StatusReport {
  /** The provider's message id (`wamid.…`). */
  id: string;
  status: ReportStatus;
  /** When it happened by the provider's clock (`timestamp`, Unix seconds); null when absent or not a time. */
  at: Date | null;
  /** A `failed` report's reason: `WhatsApp <code>: <title>` from its first error. */
  error: string | null;
}

const objectOf = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const isReportStatus = (value: unknown): value is ReportStatus => typeof value === 'string' && (REPORT_STATUSES as readonly string[]).includes(value);

const isIncomingType = (value: unknown): value is IncomingType => typeof value === 'string' && (INCOMING_TYPES as readonly string[]).includes(value);

/** E.164: `+`, a country code that does not start with 0, 8–15 digits in all (as `message.recipient.ts`). */
const E164 = /^\+[1-9]\d{7,14}$/;

const timeOf = (value: unknown): Date | null => {
  const seconds = typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
};

/** The provider's reason, worded like a send failure (`shared/channels/meta-whatsapp.ts`): `WhatsApp 131026: Message undeliverable`. */
const reasonOf = (errors: unknown): string => {
  const first = objectOf(listOf(errors)[0]);
  const code = typeof first?.code === 'number' || typeof first?.code === 'string' ? ` ${first.code}` : '';
  const title = typeof first?.title === 'string' ? first.title : typeof first?.message === 'string' ? first.message : null;
  return errorText([`WhatsApp${code}`, title].filter(Boolean).join(': '));
};

/** Every status report of a payload, in order; anything else in it (incoming messages, unknown shapes) is skipped. */
export const reportsOf = (payload: unknown): StatusReport[] => {
  const reports: StatusReport[] = [];
  for (const entry of listOf(objectOf(payload)?.entry)) {
    for (const change of listOf(objectOf(entry)?.changes)) {
      for (const item of listOf(objectOf(objectOf(change)?.value)?.statuses)) {
        const report = objectOf(item);
        if (!report) continue;
        const { id, status } = report;
        if (typeof id !== 'string' || id.length === 0 || id.length > PROVIDER_ID_MAX || !isReportStatus(status)) continue;
        reports.push({ id, status, at: timeOf(report.timestamp), error: status === 'failed' ? reasonOf(report.errors) : null });
      }
    }
  }
  return reports;
};

interface ReportChanges {
  sent_at?: Date;
  delivered_at?: Date;
  read_at?: Date;
  failed_at?: Date;
  error_message?: string;
}

/** The columns a move to the report's status sets: the time of the report (or now), and a failure's reason. */
const changesFor = (report: StatusReport, now: Date): ReportChanges => {
  const at = report.at ?? now;
  switch (report.status) {
    case 'sent':
      return { sent_at: at };
    case 'delivered':
      return { delivered_at: at };
    case 'read':
      return { read_at: at };
    case 'failed':
      return { failed_at: at, error_message: `${FAIL.provider}: ${report.error ?? 'WhatsApp'}` };
  }
};

/** A conditional move lost to a concurrent report is re-read and tried again, this many times in all. */
const MOVE_TRIES = 3;

/** Applies one report to one message; whether its status changed. */
const apply = async (message: webhookRepository.ReportedMessage, report: StatusReport, now: Date): Promise<boolean> => {
  const data = changesFor(report, now);
  let from: MessageStatus | null = message.status;
  for (let i = 0; i < MOVE_TRIES && from; i += 1) {
    if (!canMove(from, report.status)) return false;
    if (await webhookRepository.moveStatus(message.id, from, report.status, data)) {
      if (report.status === 'failed') await reportFailure(message, data.error_message ?? FAIL.provider, data.failed_at ?? now);
      return true;
    }
    from = await webhookRepository.currentStatus(message.id);
  }
  return false;
};

/**
 * Rule 23 (b): a manual message the provider failed is told to its sender — never an automatic one, and never a campaign
 * message (024 §14 rule 17: the creator gets the campaign's one summary; audit 2026-10-19 A9-1 — the worker already did this).
 */
const reportFailure = async (message: webhookRepository.ReportedMessage, error_message: string, failed_at: Date) => {
  if (message.campaign_id !== null || message.trigger !== null || message.sent_by === null) return;
  await emitMessageFailure({
    message_id: message.id,
    organization_id: message.branch.organization_id,
    branch_id: message.branch_id,
    patient_id: message.patient_id,
    patient: { ...personRef(message.patient), patient_number: message.patient.patient_number },
    channel: message.channel,
    sent_by: message.sent_by,
    error_message,
    failed_at,
  });
};

/** 024 rule 20 (research R16): one incoming message of a payload — its sender and what it says. */
export interface IncomingMessage {
  /** The sender in canonical form (`+` and the digits Meta sends as `from`). */
  from: string;
  type: IncomingType;
  /** A text's body; a quick-reply button's payload and label; an interactive reply's id and title (strings only). */
  values: string[];
  /** E1 (MSG-07): the id of the message this one replies to (`context.id`) - what ties a STOP on the shared number to one clinic. */
  contextId: string | null;
}

const textsOf = (...values: unknown[]): string[] => values.filter((v): v is string => typeof v === 'string');

/** What an incoming message says, by its type; `[]` for anything else (images, locations, reactions …). */
const valuesOf = (message: Record<string, unknown>, type: IncomingType): string[] => {
  switch (type) {
    case 'text':
      return textsOf(objectOf(message.text)?.body);
    case 'button': {
      const button = objectOf(message.button);
      return textsOf(button?.payload, button?.text);
    }
    case 'interactive': {
      const reply = objectOf(objectOf(message.interactive)?.button_reply);
      return textsOf(reply?.id, reply?.title);
    }
  }
};

/** Meta's `from` is the sender's number in digits; anything that is not an E.164 number once its digits are kept is not ours. */
const senderOf = (from: unknown): string | null => {
  if (typeof from !== 'string') return null;
  const e164 = `+${from.replace(/\D/g, '')}`;
  return E164.test(e164) ? e164 : null;
};

/**
 * Every incoming text, quick-reply button and interactive button reply of a payload (`entry[].changes[].value.messages[]`),
 * in order, with its sender; other types and malformed items are skipped.
 */
export const incomingOf = (payload: unknown): IncomingMessage[] => {
  const incoming: IncomingMessage[] = [];
  for (const entry of listOf(objectOf(payload)?.entry)) {
    for (const change of listOf(objectOf(entry)?.changes)) {
      for (const item of listOf(objectOf(objectOf(change)?.value)?.messages)) {
        const message = objectOf(item);
        const type = message?.type;
        if (!message || !isIncomingType(type)) continue;
        const from = senderOf(message.from);
        const values = valuesOf(message, type);
        const contextId = objectOf(message.context)?.id;
        if (from && values.length) incoming.push({ from, type, values, contextId: typeof contextId === 'string' && contextId !== '' ? contextId : null });
      }
    }
  }
  return incoming;
};

/**
 * Rule 20: a text is a stop when its whole text is a stop word (folded: case, spaces, Arabic letter forms); a button when
 * its payload or label is the template's stop button (or a stop word). No reply is sent.
 */
export const isStop = (message: IncomingMessage): boolean =>
  message.type === 'text' ? isStopReply(message.values[0]) : message.values.some((value) => isStopButton(value) || isStopReply(value));

/** E1 (audit MSG-07, decision D8): how long a clinic that messaged a patient from the shared number still counts as one the patient may be opting out of. */
export const SHARED_STOP_LOOKBACK_MS = 30 * 24 * 60 * 60_000;

/**
 * E1 (audit MSG-07, decision D8): which clinics a STOP on the shared platform number is for. The message the patient replied to
 * (`context.id`) names the clinic; without it (a plain text reply) every clinic that messaged that patient from the shared number in the last
 * 30 days is opted out of - the most protective reading for the patient. Nobody, when no clinic did.
 */
export const sharedNumberOwners = async (message: IncomingMessage, candidates: readonly string[], now: Date): Promise<string[]> => {
  if (message.contextId) {
    const replied = await webhookRepository.organizationOfReplied(message.contextId, candidates);
    if (replied) return [replied];
  }
  return webhookRepository.messagedSince(message.from, candidates, new Date(now.getTime() - SHARED_STOP_LOOKBACK_MS));
};

/** The `(entry, change)` pairs of a payload, each with the phone number id it was received on. */
const changesOf = (payload: unknown): Array<{ phoneNumberId: string | null; change: unknown }> => {
  const out: Array<{ phoneNumberId: string | null; change: unknown }> = [];
  for (const entry of listOf(objectOf(payload)?.entry)) {
    for (const change of listOf(objectOf(entry)?.changes)) {
      const id = objectOf(objectOf(objectOf(change)?.value)?.metadata)?.phone_number_id;
      out.push({ phoneNumberId: typeof id === 'string' && id.length > 0 ? id : null, change });
    }
  }
  return out;
};

/**
 * `POST /webhooks/whatsapp`: applies every report of the (signed) payload — `processed` = the reports that changed a
 * message — and (024 rule 20) every stop reply: marketing consent off for the patients of that number (`opted_out` = how
 * many). Other incoming messages are ignored.
 *
 * 027 (D-1, D-2, P23): each change is routed by the number it was received on to its organisation — a report is matched
 * and a stop applied inside that organisation only; on the platform's shared number a stop belongs to the clinic whose message the patient
 * replied to (`context.id`), else to every clinic that messaged them from it in the last 30 days (E1, D8); a number nobody owns is skipped.
 */
export const receive = async (payload: unknown, now: Date = new Date(), onlyOrganizationId?: string): Promise<{ processed: number; opted_out: number }> => {
  let processed = 0;
  let opted_out = 0;
  for (const { phoneNumberId, change } of changesOf(payload)) {
    const found = await channelService.ownerOfNumber(phoneNumberId);
    if (!found || (onlyOrganizationId && !found.organizationIds.includes(onlyOrganizationId))) {
      logger.warn('WhatsApp webhook entry for an unknown number skipped', { phone_number_id: phoneNumberId });
      recordWebhookError(phoneNumberId);
      continue;
    }
    // 044 (audit MSG-06): a post to a clinic's own address acts on that clinic only — never on every clinic of the shared
    // number the entry names.
    const owner = onlyOrganizationId ? { organizationIds: [onlyOrganizationId], shared: false } : found;
    const part = { entry: [{ changes: [change] }] };
    for (const report of reportsOf(part)) {
      for (const organizationId of owner.organizationIds) {
        // 028: the number's owner is known — everything from here on runs as that organisation.
        await runAsOrganization(organizationId, async () => {
          for (const message of await webhookRepository.findReportedMessages(report.id, organizationId)) {
            if (await apply(message, report, now)) processed += 1;
          }
        });
      }
    }
    for (const message of incomingOf(part)) {
      if (!isStop(message)) continue;
      let organizationIds = owner.organizationIds;
      if (owner.shared) organizationIds = await sharedNumberOwners(message, owner.organizationIds, now);
      const switchedOff: Array<{ patientId: string; organizationId: string }> = [];
      opted_out += await consentService.optOutByWhatsApp(message.from, organizationIds, now, async (patientIds, organizationId) => {
        for (const patientId of patientIds) switchedOff.push({ patientId, organizationId });
      });
      // E1 (D7): the sender hears ONE confirmation per STOP - not one per clinic or per patient it switched off (a repeated STOP switches nobody off,
      // so it sends nothing). The first switched-off patient who can take the text carries it.
      // It names the clinic when the stop reached exactly one, and is generic when it reached several.
      const nameClinic = new Set(switchedOff.map((s) => s.organizationId)).size === 1;
      for (const { patientId, organizationId } of switchedOff) {
        if (await messageService.queueOptOutConfirmation(patientId, organizationId, now, { nameClinic })) break;
      }
    }
  }
  return { processed, opted_out };
};
