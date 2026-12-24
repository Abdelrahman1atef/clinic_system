// T071-02 (079 WP-05): what the backup container recorded about its runs. Read-only, and read as the application role on purpose - `db-roles.ts`
// takes INSERT, UPDATE and DELETE on `backup_runs` away from `clinic_app`, so a screen that shows "the backup succeeded" cannot be the thing that
// made it say so. The table has no organisation column (a backup covers the installation), so there is no tenant filter here.
import prisma from '../../config/db';

export interface BackupRunRow {
  started_at: Date;
  finished_at: Date;
  outcome: string;
  reason: string | null;
  detail: string | null;
  target_kind: string;
  documents: number;
  /** The run's identity, written by the service and carried into the manifest; null on rows written before it existed. */
  attempt_id: string | null;
  /** What the run covered: `database_only`, `database_and_documents`, or `unknown`. Never derived from `documents`. */
  scope: string;
}

const COLUMNS = `"started_at", "finished_at", "outcome", "reason", "detail", "target_kind", "documents", "attempt_id", "scope"`;

/** The newest run of one outcome, or null when no run of that outcome was ever recorded. */
export const latest = async (outcome: 'success' | 'failed'): Promise<BackupRunRow | null> => {
  const rows = await prisma.$queryRawUnsafe<BackupRunRow[]>(
    `SELECT ${COLUMNS} FROM "backup_runs" WHERE "outcome" = $1 ORDER BY "finished_at" DESC LIMIT 1`,
    outcome,
  );
  return rows[0] ?? null;
};

/** How many runs are on record, so the screen can say "never" and mean it rather than "no row I could read". */
export const count = async (): Promise<number> => {
  const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "backup_runs"`);
  return Number(rows[0]?.n ?? 0);
};
