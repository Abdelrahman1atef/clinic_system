import type { Prisma } from '@prisma/client';
import prisma from '../config/db';
import { dateInZone } from './time';
import { runAsOrganization } from './request-context';

/**
 * Per-organisation, sequence-safe counters for human-readable numbers (spec §7 rule 1, reused by §9
 * encounter numbering — research R1). The UPSERT increments atomically so two concurrent callers
 * always receive different numbers.
 */
export const nextSequence = (organization_id: string, name: string): Promise<number> =>
  // 028: the counter row belongs to the organisation it counts for (row-level security).
  runAsOrganization(organization_id, async () => {
    const rows = await prisma.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequence_counters" ("organization_id", "name", "value")
    VALUES (${organization_id}::uuid, ${name}, 1)
    ON CONFLICT ("organization_id", "name") DO UPDATE SET "value" = "sequence_counters"."value" + 1, "updated_at" = now()
    RETURNING "value"`;
    return rows[0].value;
  });

/**
 * 022 research R6: the same UPSERT through a transaction client, so a rolled-back transaction rolls the
 * increment back with it. Issued numbers (invoice, payment, credit note, insurer payment) never skip.
 */
export const nextSequenceTx = async (tx: Prisma.TransactionClient, organization_id: string, name: string): Promise<number> => {
  // 028: the counter belongs to the organisation it counts for — the transaction carries it (same value a request already set).
  await tx.$executeRaw`SELECT set_config('app.organization_id', ${organization_id}, true)`;
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequence_counters" ("organization_id", "name", "value")
    VALUES (${organization_id}::uuid, ${name}, 1)
    ON CONFLICT ("organization_id", "name") DO UPDATE SET "value" = "sequence_counters"."value" + 1, "updated_at" = now()
    RETURNING "value"`;
  return rows[0].value;
};

/**
 * 022 (MVP v1.17 §12 rule 17, 20): yearly counters are named `<base>:<YYYY>`, the year taken in the organisation's time
 * zone, so `invoice:2026` restarts at 1 on the first issue of 2027 there while `payment` keeps counting.
 */
export const yearlySequenceName = (base: string, instant: Date, timeZone: string): string => `${base}:${dateInZone(instant, timeZone).slice(0, 4)}`;

/** Zero-padded counter ("00001"). */
export const padSequence = (value: number, width = 5): string => String(value).padStart(width, '0');
