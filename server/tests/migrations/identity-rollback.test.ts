import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, type SeededContext } from '../setup/auth';
import { createClinic, addMembership } from '../setup/identity';

/**
 * 035 (research R8): the identity migration's rollback script restores the previous shape — replayed inside a
 * transaction that is rolled back at the end (PostgreSQL DDL is transactional), so the test database keeps 035's shape.
 */
const ROLLBACK = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261022100000_identity_memberships.sql'), 'utf8');
const statements = ROLLBACK.split(/^-- @@$/m).map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim().length > 0);

class Rollback extends Error {}

/** Runs the rollback, lets `check` look at the result, then undoes everything. */
const replay = async (check: (tx: typeof prisma) => Promise<void>) => {
  await expect(
    prisma.$transaction(
      async (tx) => {
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
        await check(tx as unknown as typeof prisma);
        throw new Rollback('undo');
      },
      { timeout: 60_000 }
    )
  ).rejects.toBeInstanceOf(Rollback);
};

let ctx: SeededContext;

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
});
afterAll(disconnectDb);

describe('identity migration rollback', () => {
  it('puts the person’s password, factor and e-mail back on the staff row and restores the previous shape', async () => {
    await prisma.identity.update({ where: { id: ctx.userId }, data: { password_hash: await bcrypt.hash('Changed123', 4), mfa_enrolled_at: new Date() } });
    await replay(async (tx) => {
      const [{ identities }] = await tx.$queryRaw<{ identities: string | null }[]>`SELECT to_regclass('public.identities')::text AS identities`;
      expect(identities).toBeNull();
      const columns = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'identity_id'`;
      expect(columns).toHaveLength(0);
      const [{ unique }] = await tx.$queryRaw<{ unique: boolean }[]>`SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'users_email_key') AS "unique"`;
      expect(unique).toBe(true);
      const [row] = await tx.$queryRaw<{ password_hash: string; mfa_enrolled_at: Date | null }[]>`SELECT password_hash, mfa_enrolled_at FROM users WHERE id = ${ctx.userId}::uuid`;
      expect(await bcrypt.compare('Changed123', row.password_hash)).toBe(true);
      expect(row.mfa_enrolled_at).not.toBeNull();
    });
    // Rolled back: 035's shape is intact.
    expect(await prisma.identity.count()).toBeGreaterThan(0);
    await prisma.identity.update({ where: { id: ctx.userId }, data: { password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), mfa_enrolled_at: null } });
  });

  it('refuses while a person belongs to several clinics', async () => {
    const other = await createClinic('Other Clinic');
    await addMembership(ctx.userId, other, ['doctor']);
    await expect(
      prisma.$transaction(async (tx) => {
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
      })
    ).rejects.toThrow(/several clinics/);
  });
});
