import prisma from '../../config/db';

/**
 * 034 (MVP v1.30 §25 part 4): what the lifecycle notices read inside an organisation's context (row-level security
 * applies — callers run inside `runAsOrganization`).
 */
export const findRecipients = (organization_id: string, roles: readonly string[]) =>
  prisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: { in: [...roles] } } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });

export const findLocale = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { locale: true } }))?.locale ?? 'ar';
