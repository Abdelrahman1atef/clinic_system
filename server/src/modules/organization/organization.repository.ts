import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.OrganizationCreateInput) => prisma.organization.create({ data });

export const findById = (id: string) => prisma.organization.findUnique({ where: { id } });

/** 026 (`bootstrap`): finds an organisation by its exact name — the CLI's only way to identify one before it has an id. */
export const findByName = (name: string) => prisma.organization.findFirst({ where: { name } });

export const update = (id: string, data: Prisma.OrganizationUpdateInput) =>
  prisma.organization.update({ where: { id }, data });

/** 027 (MVP v1.22 §25 P12): the lifecycle status alone — the cached tenant-status check reads nothing else. */
export const findStatus = async (id: string) =>
  (await prisma.organization.findUnique({ where: { id }, select: { status: true } }))?.status ?? null;
