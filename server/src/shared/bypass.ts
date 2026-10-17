import type { Prisma } from '@prisma/client';
import { bypassDb } from '../config/db-bypass';
import { logger } from '../config/logger';

/**
 * 028 (research R1): runs `fn` with the audited bypass client. `purpose` names why — job runs log one `bypass.job`
 * line (console requests already write a platform audit entry). When `organizationId` is given the work runs in one
 * transaction that also sets the transaction-local organisation, so column defaults that read it fill in (provisioning
 * a clinic, seeding) — the policies still do not apply to this role.
 */
export const withBypass = async <T>(
  purpose: string,
  fn: (client: Prisma.TransactionClient | typeof bypassDb) => Promise<T>,
  options: { organizationId?: string; job?: boolean } = {}
): Promise<T> => {
  if (options.job) logger.info('bypass.job', { purpose, organizationId: options.organizationId });
  if (!options.organizationId) return fn(bypassDb);
  const organizationId = options.organizationId;
  return bypassDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx);
  });
};
