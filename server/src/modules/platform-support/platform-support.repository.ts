// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

const SELECT = {
  id: true, organization_id: true, branch_id: true, first_name: true, last_name: true, email: true, status: true, last_login_at: true, identity_id: true,
  identity: { select: { id: true, email: true, mfa_enrolled_at: true, status: true } },
  organization: { select: { id: true, name: true, name_ar: true, locale: true, status: true } },
  user_roles: { select: { role: { select: { slug: true } } } },
} as const;

/** Staff across organisations by e-mail or name — metadata only, at most 20 rows. */
export const searchStaff = (q: string) =>
  bypassPrisma.user.findMany({
    where: { OR: [{ email: { contains: q, mode: 'insensitive' } }, { first_name: { contains: q, mode: 'insensitive' } }, { last_name: { contains: q, mode: 'insensitive' } }] },
    select: SELECT,
    orderBy: [{ email: 'asc' }],
    take: 20,
  });

export const findStaffMember = (id: string) => bypassPrisma.user.findUnique({ where: { id }, select: SELECT });

/** 035 (§6 rule 31): every membership of a person — one per clinic — for a shared factor reset. */
export const findIdentityMembers = (identity_id: string) =>
  bypassPrisma.user.findMany({ where: { identity_id }, select: { id: true, organization_id: true }, orderBy: { created_at: 'asc' } });
