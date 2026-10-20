import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** 034 (MVP v1.30 §25 L12): the clinic's address name and its former names, inside the organisation's context. */
export const current = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { slug: true, slug_changed_at: true } });

export const formerNames = (organization_id: string) =>
  prisma.organizationSlugHistory.findMany({ where: { organization_id }, orderBy: { replaced_at: 'desc' }, select: { slug: true, replaced_at: true } });

/**
 * The old name is kept (never reused, it redirects) and the new one takes its place, in one transaction. False when
 * another clinic took the name in the meantime (a unique constraint closes the race).
 */
export const change = async (organization_id: string, from: string, to: string, at: Date): Promise<boolean> => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.organizationSlugHistory.create({ data: { organization_id, slug: from, replaced_at: at } });
      await tx.organization.update({ where: { id: organization_id }, data: { slug: to, slug_changed_at: at } });
    });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false;
    throw err;
  }
};
