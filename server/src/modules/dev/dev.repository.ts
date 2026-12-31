import { bypassDb } from '../../config/db-bypass';

// Both look-ups run before any organisation is known (like the typed sign-in's in auth.repository): under row-level
// security the application client would see no user, so they go through the audited bypass client.

/** Every active account with what the quick sign-in list shows (development only — see dev.constants.ts). */
export const findActiveUsers = () =>
  bypassDb.user.findMany({
    where: { status: 'active' },
    select: {
      id: true,
      username: true,
      email: true,
      first_name: true,
      last_name: true,
      first_name_ar: true,
      last_name_ar: true,
      organization: { select: { id: true, name: true, name_ar: true } },
      branch: { select: { id: true, name: true, name_ar: true } },
      user_roles: { select: { role: { select: { slug: true } } } },
    },
    orderBy: [{ organization: { name: 'asc' } }, { first_name: 'asc' }, { last_name: 'asc' }],
  });

/** The full row, as `auth.service.completeLogin` takes it. */
export const findUserById = (id: string) => bypassDb.user.findUnique({ where: { id } });
