import prisma from '../../config/db';

/** What the Owner sees of a screen — never its key hash. */
const LIST_SELECT = { id: true, name: true, created_at: true, last_seen_at: true, revoked_at: true } as const;

export const findBranch = (id: string, organization_id: string) =>
  prisma.branch.findFirst({ where: { id, organization_id }, select: { id: true } });

export const countLive = (branch_id: string, organization_id: string) =>
  prisma.waitingDisplay.count({ where: { branch_id, organization_id, revoked_at: null } });

export const create = (data: { id: string; organization_id: string; branch_id: string; name: string; key_hash: string; created_by: string }) =>
  prisma.waitingDisplay.create({ data, select: LIST_SELECT });

export const listByBranch = (branch_id: string, organization_id: string) =>
  prisma.waitingDisplay.findMany({ where: { branch_id, organization_id }, orderBy: { created_at: 'desc' }, select: LIST_SELECT });

/** A key's screen with its branch status — read under the organisation the key names (row-level security applies). */
export const findForKey = (id: string, organization_id: string) =>
  prisma.waitingDisplay.findFirst({
    where: { id, organization_id },
    select: { id: true, organization_id: true, branch_id: true, key_hash: true, revoked_at: true, branch: { select: { status: true } } },
  });

/** Removes a live screen; 0 rows = unknown or already removed. */
export const revoke = (id: string, branch_id: string, organization_id: string, revoked_by: string, at: Date) =>
  prisma.waitingDisplay.updateMany({ where: { id, branch_id, organization_id, revoked_at: null }, data: { revoked_at: at, revoked_by } });

/** `last_seen_at`, written only when the stored one is older than `before` (the TV polls every few seconds). */
export const touchSeen = (id: string, organization_id: string, at: Date, before: Date) =>
  prisma.waitingDisplay.updateMany({ where: { id, organization_id, OR: [{ last_seen_at: null }, { last_seen_at: { lt: before } }] }, data: { last_seen_at: at } });
