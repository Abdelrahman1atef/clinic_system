import { timingSafeEqual } from 'crypto';
import type { MessageStatus } from '@prisma/client';
import { env } from '../../config/env';
import { forbidden, notFound } from '../../shared/errors';
import { errorText } from '../../shared/channels';
import { canMove } from '../../shared/message-status';
import { emitMessageFailure } from '../../shared/message-events';
import { personRef } from '../../shared/person';
import { FAIL } from '../message/message.constants';
import * as webhookRepository from './webhook.repository';
import { CHALLENGE_MAX, PROVIDER_ID_MAX, REPORT_STATUSES, VERIFY_MODE, type ReportStatus } from './webhook.constants';

/**
 * 023 US8 (MVP v1.18 §13 rule 22, FR-034, research R13): WhatsApp delivery and read receipts. Public routes (no JWT —
 * constitution 1.1.0 VII exception), answered only when the WhatsApp provider is Meta's Cloud API (404 otherwise, as an
 * unknown route). The verification handshake echoes the challenge when the verify token matches; a report — signed,
 * checked by the validator — is walked for `entry[].changes[].value.statuses[]`, each matched by `provider_message_id`
 * and applied through the message state machine (`canMove`): sent → delivered → read with the report's time, a later
 * `failed` with the provider's reason; a report older than the message's status (read before delivered) changes nothing
 * (§21 Communication #12); an id that is not ours is ignored. Reports are not audited (the message row is the trail —
 * research R14); a manual message the provider reports failed is told to its sender like a send failure (rule 23 (b)).
 */

/** 404 (as an unknown route) unless `WHATSAPP_PROVIDER=meta` — read at call time, so a test may switch it. */
export const assertEnabled = (): void => {
  if (env.WHATSAPP_PROVIDER !== 'meta') throw notFound('errors.route_not_found');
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

/** `GET /webhooks/whatsapp`: the challenge to echo (as plain text) when the handshake is Meta's; 403 otherwise. */
export const verify = ({ mode, token, challenge }: Verification): string => {
  const echo = typeof challenge === 'string' && challenge.length > 0 && challenge.length <= CHALLENGE_MAX;
  if (mode !== VERIFY_MODE || !sameSecret(token, env.WHATSAPP_VERIFY_TOKEN) || !echo) throw forbidden('webhook.verification_failed');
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

/** Rule 23 (b): a manual message the provider failed is told to its sender (never an automatic one). */
const reportFailure = async (message: webhookRepository.ReportedMessage, error_message: string, failed_at: Date) => {
  if (message.trigger !== null || message.sent_by === null) return;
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

/** `POST /webhooks/whatsapp`: applies every report of the (signed) payload; `processed` = the reports that changed a message. */
export const receive = async (payload: unknown, now: Date = new Date()): Promise<{ processed: number }> => {
  let processed = 0;
  for (const report of reportsOf(payload)) {
    for (const message of await webhookRepository.findReportedMessages(report.id)) {
      if (await apply(message, report, now)) processed += 1;
    }
  }
  return { processed };
};
