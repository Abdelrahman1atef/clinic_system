import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from './env';

/** Prisma client bound to the test database (never the development one). */
export const prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });

/** Empties every application table so each suite starts from a known state. */
export const resetDb = async () => {
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  );
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
};

export const disconnectDb = async () => {
  await prisma.$disconnect();
};
