import crypto from 'crypto';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound, unauthorized } from '../../shared/errors';
import { gatewayNamed } from '../../shared/payments';
import { completeSession, readSession, TEST_CARDS, validSessionSignature } from '../../shared/payments/sandbox';
import { logEvent } from '../../shared/log/events';
import { hit } from '../../shared/rate-limit';
import * as subscriptionService from '../subscription/subscription.service';
import { fulfil } from './fulfilment.service';
import * as repo from './billing-webhook.repository';

/**
 * 032 (MVP v1.27 §25 rule B5; research R3, R5; contracts/gateway.md): a payment gateway's callback. Its signature is
 * checked over the exact bytes; every callback is recorded once by (provider, event id), so a repeat changes nothing;
 * the body is never trusted — the payment is read back from the gateway and applied by the subscription service. An
 * unsigned callback is recorded under its own id (never the id it claims, so a forged one cannot block the real one).
 */
export type CallbackOutcome = 'applied' | 'ignored' | 'duplicate';

const digestOf = (raw: Buffer) => crypto.createHash('sha256').update(raw).digest('hex');
const printable = (value: unknown) => (typeof value === 'string' ? value.replace(/[^\w.:-]/g, '').slice(0, 100) : '');

/** The id and type a body claims, read only to describe a refused callback. */
const claimed = (raw: Buffer): { id: string; type: string } => {
  try {
    const parsed = JSON.parse(raw.toString('utf8')) as { eventId?: unknown; type?: unknown };
    return { id: printable(parsed.eventId), type: printable(parsed.type) || 'unknown' };
  } catch {
    return { id: '', type: 'unknown' };
  }
};

/**
 * Audit 2026-10-19 (AUD-23): a refused callback is recorded (rule B5) only while its address stays under
 * `RATE_LIMIT_WEBHOOK_REFUSED` per 15 minutes — a flood of forged callbacks cannot grow `gateway_events` without bound.
 * Fails closed: with Redis down, nothing is recorded (the callback is still refused and logged).
 */
const mayRecordRefused = async (address: string | null): Promise<boolean> => {
  try {
    return (await hit(`rl:webhook-refused:${address ?? 'unknown'}`, env.RATE_LIMIT_WEBHOOK_REFUSED, 15 * 60)).allowed;
  } catch (err) {
    logger.warn('Refused callback limit unavailable — not recorded', { error: (err as Error).message });
    return false;
  }
};

export const handleCallback = async (
  provider: string,
  raw: Buffer,
  headers: Record<string, string | string[] | undefined>,
  now: Date = new Date(),
  address: string | null = null
): Promise<CallbackOutcome> => {
  const gateway = gatewayNamed(provider);
  if (!gateway) throw notFound('errors.route_not_found');
  const payload_digest = digestOf(raw);
  if (!gateway.verifySignature(raw, headers)) {
    const claim = claimed(raw);
    if (await mayRecordRefused(address)) {
      await repo.recordEvent({
        provider, event_id: `unsigned:${crypto.randomUUID()}`, type: claim.type.slice(0, 60), signature_valid: false, payload_digest, outcome: 'rejected',
        error: claim.id ? `claimed event ${claim.id}` : null,
      });
    }
    logEvent('billing.callback', { provider, type: claim.type, outcome: 'rejected' }, 'warn');
    throw unauthorized('errors.gateway_signature_invalid');
  }
  let event;
  try {
    event = gateway.parseEvent(raw);
  } catch {
    throw new AppError(400, 'webhook.invalid_payload');
  }
  const row =
    (await repo.recordEvent({ provider, event_id: event.eventId.slice(0, 120), type: event.type.slice(0, 60), signature_valid: true, payload_digest, outcome: 'received' })) ??
    (await repo.reclaimFailed(provider, event.eventId.slice(0, 120)));
  if (!row) {
    logEvent('billing.callback', { provider, type: event.type, outcome: 'duplicate' });
    return 'duplicate';
  }
  try {
    let outcome: 'applied' | 'ignored' = 'ignored';
    // False when this delivery leaves the event open for a provider retry to finish - see the `in_progress` branch below.
    let settle = true;
    // A refund is started by us and recorded when it is made; its callbacks (and a dispute's) only confirm and are recorded as events - they never settle a payment.
    if (!event.type.startsWith('refund.') && !event.type.startsWith('dispute.')) {
      const result = await gateway.retrievePayment(event.providerPaymentId);
      if (result) {
        const lookup = result.paymentId ? await repo.findPaymentById(result.paymentId) : await repo.findPaymentByProviderId(event.providerPaymentId);
        if (!lookup) {
          outcome = await subscriptionService.applyGatewayResult(event.providerPaymentId, result, null, now);
        } else {
          // 079 WP-07 T069-01: one attempt per payment, keyed on the payment rather than on the callback - so a redelivery under a new event id, or an
          // operator's retry, reads what the first attempt did instead of applying it again. `gateway_events` above still answers the other question
          // ("did we already see this callback"); neither replaces the other.
          const applied = await fulfil(
            { organization_id: lookup.organization_id, idempotency_key: `payment:${provider}:${event.providerPaymentId}`, kind: 'gateway_payment' },
            () => subscriptionService.applyGatewayResult(event.providerPaymentId, result, lookup, now)
          );
          if (applied.outcome === 'in_progress') {
            // 079 WP-07 T069-01: another caller holds this attempt and is still working on it. The event is left unfinished on purpose - finishing it would
            // tell the provider we are done with a callback whose fulfilment may yet fail, and its retry would never come. Left `received`, a repeat inside
            // `STALE_RECEIVED_MS` answers `duplicate` (the winner is still working) and one after it reclaims the event and resumes the same attempt row.
            settle = false;
            outcome = 'ignored';
          } else {
            outcome = applied.outcome === 'granted' ? applied.result : 'ignored';
          }
        }
      }
    }
    if (settle) await repo.finishEvent(row.id, outcome);
    logEvent('billing.callback', { provider, type: event.type, outcome });
    return outcome;
  } catch (err) {
    await repo.finishEvent(row.id, 'failed', (err as Error).message).catch(() => undefined);
    logEvent('billing.callback', { provider, type: event.type, outcome: 'failed' }, 'error');
    throw err;
  }
};

// ---- the sandbox gateway's hosted page (research R4) --------------------------------------------------------------------

const sandboxOnly = () => {
  if (env.PAYMENT_GATEWAY !== 'sandbox') throw notFound('errors.route_not_found');
};

export interface SandboxPage {
  expired: boolean;
  kind: 'payment' | 'card_setup';
  amount: string;
  description: string;
  cards: typeof TEST_CARDS;
}

/** What the sandbox page shows for a session (a used or expired session shows a notice). */
export const sandboxPage = async (sessionId: string, signature: unknown): Promise<SandboxPage> => {
  sandboxOnly();
  if (!validSessionSignature(sessionId, signature)) throw notFound('errors.route_not_found');
  const session = await readSession(sessionId);
  return { expired: !session, kind: session?.kind ?? 'payment', amount: session?.amount ?? '', description: session?.description ?? '', cards: TEST_CARDS };
};

/**
 * The sandbox page's choice: the outcome is recorded by the sandbox gateway, its signed callback is handled exactly as
 * a real gateway's would be, and the browser goes back to the clinic app. `card` absent or `cancel` = cancelled.
 */
export const sandboxChoose = async (sessionId: string, signature: unknown, card: string | null): Promise<string> => {
  sandboxOnly();
  if (!validSessionSignature(sessionId, signature)) throw notFound('errors.route_not_found');
  const completed = await completeSession(sessionId, card && card !== 'cancel' ? card : null);
  if (!completed) return `${env.CLIENT_URL.replace(/\/$/, '')}/admin/subscription`;
  try {
    await handleCallback('sandbox', completed.rawBody, { 'x-signature': completed.signature });
  } catch (err) {
    // The return page polls the payment, so a handling error is logged here and shown there as "still pending".
    logger.warn('Sandbox callback handling failed', { error: (err as Error).message });
  }
  return completed.returnUrl;
};
