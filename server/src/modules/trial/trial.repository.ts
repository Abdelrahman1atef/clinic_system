// 028: cross-organisation by design - the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/** The clinics whose trial the daily job looks at: trialing ones, and past-due ones the trial put there. */
export const findInTrial = () =>
  bypassPrisma.organization.findMany({
    where: { OR: [{ status: 'trialing', trial_ends_at: { not: null } }, { status: 'past_due', status_cause: 'trial_ended' }] },
    select: { id: true, name: true, locale: true, status: true, status_cause: true, trial_ends_at: true, status_changed_at: true },
    orderBy: { created_at: 'asc' },
  });

/** Active Owners of a clinic (name-free: the notice only needs an address and an id). */
export const findOwners = (organization_id: string) =>
  bypassPrisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });
