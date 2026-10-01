import prisma from '../../config/db';

/** The only file touching Prisma for the follow-up list (constitution VI). Read-only: a row is derived, never stored. */

export const findOrganizationTimezone = (id: string) => prisma.organization.findUnique({ where: { id }, select: { timezone: true } });
