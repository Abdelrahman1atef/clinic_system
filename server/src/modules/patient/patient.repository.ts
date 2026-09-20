import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const countByBranch = (branch_id: string) => prisma.patient.count({ where: { branch_id } });

export const create = (data: Prisma.PatientUncheckedCreateInput) => prisma.patient.create({ data });

export const findMany = (branch_id: string, skip: number, take: number) =>
  prisma.patient.findMany({ where: { branch_id, status: 'active' }, skip, take, orderBy: { created_at: 'desc' } });

export const findById = (id: string) =>
  prisma.patient.findUnique({
    where: { id },
    include: { appointments: { take: 5, orderBy: { date: 'desc' } } },
  });

export const update = (id: string, data: Prisma.PatientUncheckedUpdateInput) => prisma.patient.update({ where: { id }, data });

export const softDelete = (id: string) => prisma.patient.update({ where: { id }, data: { status: 'inactive' } });

export const search = (branch_id: string, query: string, take = 10) =>
  prisma.patient.findMany({
    where: {
      branch_id,
      status: 'active',
      OR: [
        { first_name: { contains: query, mode: 'insensitive' } },
        { last_name: { contains: query, mode: 'insensitive' } },
        { phone: { contains: query } },
        { national_id: { contains: query } },
        { patient_number: { contains: query, mode: 'insensitive' } },
      ],
    },
    take,
  });
