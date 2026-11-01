// 032 (MVP v1.27 §25 rule B5): gateway callbacks are platform-level — no clinic until the payment they name is found —
// so this repository uses the audited bypass client (tests/architecture/bypass-usage.test.ts).
import { Prisma } from '@prisma/client';
import prisma from '../../config/db-bypass';

/** Records a callback by provider and event id; `null` when that event was recorded before (a repeat). */
export const recordEvent = async (data: { provider: string; event_id: string; type: string; signature_valid: boolean; payload_digest: string; outcome: string; error?: string | null }) => {
  try {
    return await prisma.gatewayEvent.create({ data });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
};

/** Audit FIN-08 (C5-08): an event still `received` after this long was interrupted (a process stop) - its redelivery is handled again. */
export const STALE_RECEIVED_MS = 10 * 60 * 1000;

/**
 * A repeat of an event whose handling failed is handled again (the gateway retries on our error); so is a repeat of one that stayed
 * `received` for longer than STALE_RECEIVED_MS without being finished (audit FIN-08) - a younger one is still being handled and
 * answers `duplicate`. Handling is idempotent (a redelivered success finishes what stopped half-way, never a second charge).
 */
export const reclaimFailed = async (provider: string, event_id: string): Promise<{ id: string } | null> => {
  const { count } = await prisma.gatewayEvent.updateMany({
    where: { provider, event_id, OR: [{ outcome: 'failed' }, { outcome: 'received', processed_at: null, received_at: { lt: new Date(Date.now() - STALE_RECEIVED_MS) } }] },
    data: { outcome: 'received', error: null, received_at: new Date() },
  });
  return count === 1 ? prisma.gatewayEvent.findUnique({ where: { provider_event_id: { provider, event_id } }, select: { id: true } }) : null;
};

export const finishEvent =(id: string, outcome: string, error: string | null = null) =>
  prisma.gatewayEvent.update({ where: { id }, data: { outcome, error: error ? error.slice(0, 300) : null, processed_at: new Date() } });

export const findPaymentByProviderId = (provider_payment_id: string) =>
  prisma.platformPayment.findUnique({ where: { provider_payment_id }, select: { id: true, organization_id: true } });

export const findPaymentById = (id: string) => prisma.platformPayment.findUnique({ where: { id }, select: { id: true, organization_id: true } });
