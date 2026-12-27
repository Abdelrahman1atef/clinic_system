// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export interface FailedMessagesRow {
  organization_id: string;
  name: string;
  failed: number;
}

/** Failed messages of the last 24 hours per clinic (counts only — no recipient, no text). */
export const failedMessagesLastDay = async (since: Date): Promise<FailedMessagesRow[]> =>
  (
    await bypassPrisma.$queryRaw<Array<{ organization_id: string; name: string; failed: bigint }>>`
      SELECT o."id" AS organization_id, o."name" AS name, COUNT(*) AS failed
      FROM "messages" m
      JOIN "branches" b ON b."id" = m."branch_id"
      JOIN "organizations" o ON o."id" = b."organization_id"
      WHERE m."status" = 'failed' AND m."failed_at" >= ${since}
      GROUP BY o."id", o."name"
      ORDER BY COUNT(*) DESC
      LIMIT 20`
  ).map((r) => ({ organization_id: r.organization_id, name: r.name, failed: Number(r.failed) }));
