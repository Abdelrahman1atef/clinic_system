import prisma from '../../config/db';

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true } });
