import prisma from '../config/db';

/**
 * Per-organisation, sequence-safe counters for human-readable numbers (spec §7 rule 1, reused by §9
 * encounter numbering — research R1). The UPSERT increments atomically so two concurrent callers
 * always receive different numbers.
 */
export const nextSequence = async (organization_id: string, name: string): Promise<number> => {
  const rows = await prisma.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequence_counters" ("organization_id", "name", "value")
    VALUES (${organization_id}::uuid, ${name}, 1)
    ON CONFLICT ("organization_id", "name") DO UPDATE SET "value" = "sequence_counters"."value" + 1, "updated_at" = now()
    RETURNING "value"`;
  return rows[0].value;
};
