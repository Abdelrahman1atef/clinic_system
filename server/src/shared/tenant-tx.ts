import type { Prisma } from '@prisma/client';
import { basePrisma } from '../config/db';

/**
 * 027 (FR-044, MVP v1.22 §25 P16) + 028 (research R1): runs `fn` in one transaction that carries the given organisation
 * as the transaction-local setting (`app.organization_id`) the row-level policies match — regardless of which
 * organisation, if any, the surrounding context holds. The setting is local to the transaction and is gone after
 * commit, so a pooled connection never carries one organisation's id into the next request.
 */
export const withOrganization = <T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  basePrisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx);
  });
