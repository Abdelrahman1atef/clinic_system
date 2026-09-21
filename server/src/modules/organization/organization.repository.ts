import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.OrganizationCreateInput) => prisma.organization.create({ data });

export const findById = (id: string) => prisma.organization.findUnique({ where: { id } });

export const update = (id: string, data: Prisma.OrganizationUpdateInput) =>
  prisma.organization.update({ where: { id }, data });
