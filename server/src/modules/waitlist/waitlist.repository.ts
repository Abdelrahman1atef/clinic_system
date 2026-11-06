import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

const INCLUDE = {
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, phone: true } },
  provider: { select: { id: true, first_name: true, last_name: true } },
  service: { select: { id: true, name: true } },
  appointment: { select: { id: true, appointment_number: true, date: true, start_time: true } },
} as const;

export const create = (data: Prisma.WaitlistEntryUncheckedCreateInput) => prisma.waitlistEntry.create({ data, include: INCLUDE });

export const findMany = (branch_id: string, organization_id: string, status?: Prisma.WaitlistEntryWhereInput['status']) =>
  prisma.waitlistEntry.findMany({
    where: { branch_id, branch: { organization_id }, ...(status ? { status } : {}) },
    include: INCLUDE,
    orderBy: [{ priority: 'desc' }, { created_at: 'asc' }],
  });

export const findById = (id: string, organization_id: string) => prisma.waitlistEntry.findFirst({ where: { id, branch: { organization_id } }, include: INCLUDE });

export const update = (id: string, data: Prisma.WaitlistEntryUncheckedUpdateInput) => prisma.waitlistEntry.update({ where: { id }, data, include: INCLUDE });

export const remove = (id: string) => prisma.waitlistEntry.delete({ where: { id } });

/** Audit G12: "today" for the expiry is the clinic's day, not the UTC one. */
export const findOrganizationTimezone = (organization_id: string) => prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } });

/** Spec §8 rule 9: entries whose preferred date passed expire (lazy, on read). */
export const expirePast = (branch_id: string, today: Date) =>
  prisma.waitlistEntry.updateMany({
    where: { branch_id, status: { in: ['waiting', 'contacted'] }, preferred_date: { lt: today } },
    data: { status: 'expired' },
  });

export const findPatient = (id: string, organization_id: string) => prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true } });

/** 015 R10: inside the booking transaction — waiting/contacted → booked with the appointment; 0 rows = someone else got there first. */
export const markBookedTx = (tx: Prisma.TransactionClient, id: string, appointment_id: string) =>
  tx.waitlistEntry.updateMany({ where: { id, status: { in: ['waiting', 'contacted'] } }, data: { status: 'booked', appointment_id } });
