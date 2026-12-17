// T038-02 (079 WP-05): the custody record. Read by the application (the clinic's screen); written only by `cli/custody-record.ts`, which runs on the
// installation's owner connection - `db-roles.ts` revokes INSERT, UPDATE and DELETE from `clinic_app`, so the running application cannot author a
// record of who holds the key.
import prisma from '../../config/db';
import type { CustodyRow } from './backup-key.rules';

/** Newest first: the current state is the newest row, and the history is what lets the screen explain how it got there. */
export const history = async (limit = 50): Promise<(CustodyRow & { recorded_at: Date; recorded_by: string })[]> =>
  prisma.backupKeyCustody.findMany({
    orderBy: [{ recorded_at: 'desc' }, { id: 'desc' }],
    take: limit,
  }) as unknown as Promise<(CustodyRow & { recorded_at: Date; recorded_by: string })[]>;

export const create = async (data: Parameters<typeof prisma.backupKeyCustody.create>[0]['data']) => prisma.backupKeyCustody.create({ data });
