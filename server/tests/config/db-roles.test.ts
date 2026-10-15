import { PrismaClient } from '@prisma/client';
import { roleStatements } from '../../src/cli/db-roles';
import { TEST_DATABASE_URL } from '../setup/env';

/**
 * 028 US1 (T004/T023): the role script builds idempotent statements, and the production start-up check refuses a
 * connection whose role is a superuser or bypasses row-level security.
 */
describe('db-roles statements', () => {
  it('creates both roles idempotently and grants tables and sequences, with default privileges for later tables', () => {
    const sql = roleStatements({ app: "pa'ss", bypass: 'pb' }).join(';\n');
    expect(sql).toContain('NOSUPERUSER NOBYPASSRLS');
    expect(sql).toMatch(/clinic_bypass LOGIN NOSUPERUSER BYPASSRLS/);
    expect(sql).toContain("PASSWORD 'pa''ss'");
    expect(sql).toContain('ALTER DEFAULT PRIVILEGES');
    expect(sql).toContain('ON ALL SEQUENCES');
  });

  it('leaves passwords alone when none is given', () => {
    expect(roleStatements({}).join(';')).not.toContain('PASSWORD');
  });
});

describe('start-up role check', () => {
  const probe = async (url: string, production: boolean) => {
    jest.resetModules();
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      const db = await import('../../src/config/db');
      const warn = jest.fn();
      const result = await db.assertApplicationRoleIsSafe({ production, warn }).then(() => 'ok', (err: Error) => err.message);
      await db.basePrisma.$disconnect();
      return { result, warn };
    } finally {
      process.env.DATABASE_URL = previous;
    }
  };

  it('refuses a superuser connection in production and only warns in development', async () => {
    const superUser = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await superUser.$disconnect();
    const production = await probe(TEST_DATABASE_URL, true);
    expect(production.result).toMatch(/bypasses row-level security/);
    const development = await probe(TEST_DATABASE_URL, false);
    expect(development.result).toBe('ok');
    expect(development.warn).toHaveBeenCalledTimes(1);
  });
});
