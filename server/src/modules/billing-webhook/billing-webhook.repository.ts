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

/** A repeat of an event whose handling failed is handled again (the gateway retries on our error): true when reclaimed. */
export const reclaimFailed = async (provider: string, event_id: string): Promise<{ id: string } | null> => {
  const { count } = await prisma.gatewayEvent.updateMany({ where: { provider, event_id, outcome: 'failed' }, data: { outcome: 'received', error: null } });
  return count === 1 ? prisma.gatewayEvent.findUnique({ where: { provider_event_id: { provider, event_id } }, select: { id: true } }) : null;
};

export const finishEvent =(id: string, outcome: string, error: string | null = null) =>
  prisma.gatewayEvent.update({ where: { id }, data: { outcome, error: error ? error.slice(0, 300) : null, processed_at: new Date() } });

export const findPaymentByProviderId = (provider_payment_id: string) =>
  prisma.platformPayment.findUnique({ where: { provider_payment_id }, select: { id: true, organization_id: true } });

export const findPaymentById = (id: string) => prisma.platformPayment.findUnique({ where: { id }, select: { id: true, organization_id: true } });
