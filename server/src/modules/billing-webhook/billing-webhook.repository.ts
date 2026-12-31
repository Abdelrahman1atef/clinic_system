// 032 (MVP v1.27 §25 rule B5): gateway callbacks are platform-level — no clinic until the payment they name is found —
// so this repository uses the audited bypass client (tests/architecture/bypass-usage.test.ts).
import { Prisma } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';
import { STALE_IN_FLIGHT_MS } from '../../shared/stale-window';

/** Records a callback by provider and event id; `null` when that event was recorded before (a repeat). */
export const recordEvent = async (data: { provider: string; event_id: string; type: string; signature_valid: boolean; payload_digest: string; outcome: string; error?: string | null }) => {
  try {
    return await bypassPrisma.gatewayEvent.create({ data });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
};

/**
 * Audit FIN-08 (C5-08): an event still `received` after this long was interrupted (a process stop) - its redelivery is handled again. The window itself is
 * shared with the fulfilment attempt's `taken_at`, which answers the same question about a row left `pending`.
 */
export const STALE_RECEIVED_MS = STALE_IN_FLIGHT_MS;

/**
 * A repeat of an event whose handling failed is handled again (the gateway retries on our error); so is a repeat of one that stayed
 * `received` for longer than STALE_RECEIVED_MS without being finished (audit FIN-08) - a younger one is still being handled and
 * answers `duplicate`. Handling is idempotent (a redelivered success finishes what stopped half-way, never a second charge).
 */
export const reclaimFailed = async (provider: string, event_id: string): Promise<{ id: string } | null> => {
  const { count } = await bypassPrisma.gatewayEvent.updateMany({
    where: { provider, event_id, OR: [{ outcome: 'failed' }, { outcome: 'received', processed_at: null, received_at: { lt: new Date(Date.now() - STALE_RECEIVED_MS) } }] },
    data: { outcome: 'received', error: null, received_at: new Date() },
  });
  return count === 1 ? bypassPrisma.gatewayEvent.findUnique({ where: { provider_event_id: { provider, event_id } }, select: { id: true } }) : null;
};

export const finishEvent =(id: string, outcome: string, error: string | null = null) =>
  bypassPrisma.gatewayEvent.update({ where: { id }, data: { outcome, error: error ? error.slice(0, 300) : null, processed_at: new Date() } });

export const findPaymentByProviderId = (provider_payment_id: string) =>
  bypassPrisma.platformPayment.findUnique({ where: { provider_payment_id }, select: { id: true, organization_id: true } });

export const findPaymentById = (id: string) => bypassPrisma.platformPayment.findUnique({ where: { id }, select: { id: true, organization_id: true } });
