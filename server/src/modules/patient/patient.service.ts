import prisma from '../../config/db';

export const createPatient = async (data: any, created_by: string) => {
  // Generate patient number: P-{count+1}
  const count = await prisma.patient.count({
    where: { branch_id: data.branch_id }
  });
  const patient_number = `P-${String(count + 1).padStart(5, '0')}`;

  return prisma.patient.create({
    data: {
      ...data,
      patient_number,
      created_by
    }
  });
};

export const getPatients = async (branch_id: string, skip: number = 0, take: number = 20) => {
  return prisma.patient.findMany({
    where: { branch_id, status: 'active' },
    skip,
    take,
    orderBy: { created_at: 'desc' }
  });
};

export const getPatientById = async (id: string) => {
  return prisma.patient.findUnique({
    where: { id },
    include: {
      appointments: {
        take: 5,
        orderBy: { date: 'desc' }
      }
    }
  });
};

export const updatePatient = async (id: string, data: any) => {
  return prisma.patient.update({
    where: { id },
    data
  });
};

export const deletePatient = async (id: string) => {
  return prisma.patient.update({
    where: { id },
    data: { status: 'inactive' }
  });
};

export const searchPatients = async (branch_id: string, query: string) => {
  return prisma.patient.findMany({
    where: {
      branch_id,
      status: 'active',
      OR: [
        { first_name: { contains: query, mode: 'insensitive' } },
        { last_name: { contains: query, mode: 'insensitive' } },
        { phone: { contains: query } },
        { national_id: { contains: query } },
        { patient_number: { contains: query, mode: 'insensitive' } }
      ]
    },
    take: 10
  });
};
