import type { SupportAccess } from '@prisma/client';
import prisma from '../../config/db';

/** The clinic's own setting (row-level security scopes it to the signed-in organisation). */
export const findSetting = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, support_access: true } });

export const updateSetting = (organization_id: string, support_access: SupportAccess) =>
  prisma.organization.update({ where: { id: organization_id }, data: { support_access }, select: { id: true, support_access: true } });
