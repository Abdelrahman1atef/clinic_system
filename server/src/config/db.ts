import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/** 026 (FR-017, R?): the database half of `GET /health/ready` — never throws, resolves `false` on any failure. */
export const pingDatabase = async (): Promise<boolean> => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
};

export default prisma;
