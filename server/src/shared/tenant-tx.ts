import type { Prisma } from '@prisma/client';
import prisma from '../config/db';

/**
 * 027 (FR-044, MVP v1.22 §25 P16): runs `fn` in one transaction that carries the organisation as a transaction-local
 * setting (`app.organization_id`). Nothing reads it yet — feature 028's row-level security policies will — but data
 * access is shaped for it now, so adopting RLS later changes no call site. The setting is local to the transaction and
 * is gone after commit, so a pooled connection never carries one organisation's id into the next request.
 */
export const withOrganization = <T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
    return fn(tx);
  });
