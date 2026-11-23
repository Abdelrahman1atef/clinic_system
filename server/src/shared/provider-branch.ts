import type { Prisma } from '@prisma/client';

/**
 * 047 (MVP v1.45 §6 rule 35) + the owner's note of 2026-11-13: a provider works in a branch when it is their default, one of their
 * assigned branches (`user_branches`), or a role of theirs grants `branches:access_all`. Never the default column alone. The one
 * rule for every list of a branch's providers - booking, the calendar's columns, the Today board (owner's report 2026-11-23).
 */
export const worksInBranch = (branch_id: string): Prisma.UserWhereInput[] => [
  { branch_id },
  { branches: { some: { branch_id } } },
  { user_roles: { some: { role: { role_permissions: { some: { permission: { resource: 'branches', action: 'access_all' } } } } } } },
];
