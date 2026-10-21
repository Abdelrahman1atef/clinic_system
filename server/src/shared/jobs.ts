import type { Prisma } from '@prisma/client';
import { bypassDb } from '../config/db-bypass';
import { runAsOrganization } from './request-context';

/**
 * 028 (research R1): job fan-out. A scheduled job has no request, so it first lists the organisations it serves through
 * the audited bypass client (the only cross-organisation read a job does), then runs each organisation's unit of work
 * inside `runAsOrganization` so every query in it carries that organisation and the row-level policies apply.
 */
export const organizationsForJob = <T extends Prisma.OrganizationFindManyArgs>(args: Prisma.SelectSubset<T, Prisma.OrganizationFindManyArgs>) =>
  // 034 (§25 L10): no job ever reaches a deleted organisation.
  bypassDb.organization.findMany<T>({
    ...(args as Prisma.OrganizationFindManyArgs),
    where: { AND: [(args as Prisma.OrganizationFindManyArgs).where ?? {}, { status: { not: 'deleted' } }] },
  } as Prisma.SelectSubset<T, Prisma.OrganizationFindManyArgs>);

/** Runs `work` as `organizationId` — a thin, named alias that reads well at job call sites. */
export const asOrganization = <R>(organizationId: string, work: () => Promise<R>): Promise<R> => runAsOrganization(organizationId, work);
