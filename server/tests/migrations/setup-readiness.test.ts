import fs from 'fs';
import path from 'path';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { createClinic } from '../setup/identity';

/**
 * 049 (MVP v1.47 §5 SR9, owner decision D1 = A): the `setup_readiness` migration's data step, replayed — an existing clinic's
 * default fee of exactly 0 becomes "not set" (asked once), any other value and every provider's own fee stay, and the billing
 * settings count as confirmed from the earliest of their first recorded save, the first issued invoice and the first payment —
 * and its rollback script (NULL → 0, NOT NULL, DEFAULT 0, the new columns dropped), replayed in a transaction that is undone.
 */
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith('_setup_readiness'));
  if (!folder) throw new Error('setup_readiness migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

/** Everything from the DATA STEP on, as statements — a `DO $$ … $$` block stays one statement. */
const dataStepStatements = (): string[] => {
  const sql = migrationSql();
  const body = sql
    .slice(sql.lastIndexOf('\n', sql.indexOf('DATA STEP')))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  const out: string[] = [];
  let current = '';
  let inBlock = false;
  for (const line of body.split('\n')) {
    current += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
    if (!inBlock && line.trimEnd().endsWith(';')) {
      if (current.trim()) out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
};

const runDataSteps = async () => {
  for (const statement of dataStepStatements()) await prisma.$executeRawUnsafe(statement);
};

const ROLLBACK = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261029100000_setup_readiness.sql'), 'utf8');
const rollbackStatements = ROLLBACK.split(/^-- @@$/m).map((s) => s.trim()).filter((s) => s.replace(/^--.*$/gm, '').trim().length > 0);

class Rollback extends Error {}

/** Runs the rollback, lets `check` look at the result, then undoes everything (PostgreSQL DDL is transactional). */
const replayRollback = async (check: (tx: typeof prisma) => Promise<void>) => {
  await expect(
    prisma.$transaction(
      async (tx) => {
        for (const statement of rollbackStatements) await tx.$executeRawUnsafe(statement);
        await check(tx as unknown as typeof prisma);
        throw new Rollback('undo');
      },
      { timeout: 60_000 }
    )
  ).rejects.toBeInstanceOf(Rollback);
};

type Clinic = { organizationId: string; branchId: string };

/** A member and a patient of the clinic — what an invoice and a payment need. */
const staffAndPatient = async (clinic: Clinic, label: string, n: number) => {
  const user = await prisma.user.create({
    data: { organization_id: clinic.organizationId, branch_id: clinic.branchId, email: `${label}@setup-readiness.test`, password_hash: '!x', first_name: label, last_name: 'Staff' },
  });
  const patient = await prisma.patient.create({
    data: { branch_id: clinic.branchId, patient_number: `P-SR-${n}`, first_name: 'Past', last_name: label, phone: `+96650009500${n}` },
  });
  return { userId: user.id, patientId: patient.id };
};

const invoiceOf = (clinic: Clinic, who: { userId: string; patientId: string }, data: { status: 'draft' | 'issued'; issued_at: Date | null; number: string | null }) =>
  prisma.invoice.create({
    data: {
      organization_id: clinic.organizationId, branch_id: clinic.branchId, patient_id: who.patientId, invoice_date: new Date('2026-01-01'), created_by: who.userId,
      status: data.status, issued_at: data.issued_at, invoice_number: data.number,
    },
  });

const orgOf = (id: string) => prisma.organization.findUniqueOrThrow({ where: { id } });

afterAll(disconnectDb);

describe('setup_readiness data step (§5 SR9)', () => {
  let a: SeededContext;
  let b: Clinic;
  let c: Clinic;
  let d: Clinic;

  beforeAll(async () => {
    await resetDb();
    a = await seedOrgBranchAdmin({ setup: false });
    b = await createClinic('Invoiced Clinic');
    c = await createClinic('Paid Clinic');
    d = await createClinic('Untouched Clinic');
  });

  it('turns a default fee of exactly 0 into not set, keeping any other value and every provider\'s own fee', async () => {
    await prisma.organization.update({ where: { id: a.organizationId }, data: { default_new_consultation_fee: 0, default_follow_up_fee: 150 } });
    await prisma.organization.update({ where: { id: b.organizationId }, data: { default_new_consultation_fee: 0, default_follow_up_fee: 0 } });
    await prisma.user.update({ where: { id: a.userId }, data: { is_provider: true, new_consultation_fee: 0, follow_up_fee: 40 } });
    await runDataSteps();
    await runDataSteps();
    const first = await orgOf(a.organizationId);
    expect(first.default_new_consultation_fee).toBeNull();
    expect(first.default_follow_up_fee?.toString()).toBe('150');
    expect(await orgOf(b.organizationId)).toMatchObject({ default_new_consultation_fee: null, default_follow_up_fee: null });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
    expect([owner.new_consultation_fee?.toString(), owner.follow_up_fee?.toString()]).toEqual(['0', '40']);
  });

  it('confirms the billing settings from the earliest of the first recorded save, the first issued invoice and the first payment — none = not confirmed', async () => {
    for (const id of [a.organizationId, b.organizationId, c.organizationId, d.organizationId]) {
      await prisma.organization.update({ where: { id }, data: { billing_confirmed_at: null } });
    }
    const saved = new Date('2026-01-02T08:00:00.000Z');
    const issuedB = new Date('2026-02-01T09:00:00.000Z');
    const paidC = new Date('2026-04-01T10:00:00.000Z');

    // a: a recorded save, then a later issued invoice — the save is the earlier one.
    await prisma.auditLog.create({
      // An audit row always names its actor (audit_logs_actor_check).
      data: { organization_id: a.organizationId, user_id: a.userId, action: 'update', entity_type: 'billing_settings', entity_id: a.organizationId, description: 'billing settings saved', created_at: saved },
    });
    const staffA = await staffAndPatient(a, 'alpha', 1);
    await invoiceOf(a, staffA, { status: 'issued', issued_at: new Date('2026-03-01T09:00:00.000Z'), number: 'INV-2026-00001' });
    // b: an issued invoice only (a draft never counts).
    const staffB = await staffAndPatient(b, 'bravo', 2);
    await invoiceOf(b, staffB, { status: 'draft', issued_at: null, number: null });
    await invoiceOf(b, staffB, { status: 'issued', issued_at: issuedB, number: 'INV-2026-00001' });
    // c: a payment on an invoice (its draft row carries no issue time).
    const staffC = await staffAndPatient(c, 'charlie', 3);
    const draftC = await invoiceOf(c, staffC, { status: 'draft', issued_at: null, number: null });
    await prisma.payment.create({
      data: {
        organization_id: c.organizationId, invoice_id: draftC.id, patient_id: staffC.patientId, payment_number: 'PAY-2026-00001', amount: 10, payment_method: 'cash',
        payment_date: new Date('2026-04-01'), received_by: staffC.userId, created_at: paidC,
      },
    });

    await runDataSteps();
    expect((await orgOf(a.organizationId)).billing_confirmed_at?.toISOString()).toBe(saved.toISOString());
    expect((await orgOf(b.organizationId)).billing_confirmed_at?.toISOString()).toBe(issuedB.toISOString());
    expect((await orgOf(c.organizationId)).billing_confirmed_at?.toISOString()).toBe(paidC.toISOString());
    expect((await orgOf(d.organizationId)).billing_confirmed_at).toBeNull();
  });

  it('keeps a confirmation already recorded', async () => {
    const already = new Date('2025-12-01T00:00:00.000Z');
    await prisma.organization.update({ where: { id: a.organizationId }, data: { billing_confirmed_at: already } });
    await runDataSteps();
    expect((await orgOf(a.organizationId)).billing_confirmed_at?.toISOString()).toBe(already.toISOString());
  });
});

describe('setup_readiness rollback', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin({ setup: false });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_follow_up_fee: 75 } });
  });

  it('reads a fee not set as 0 again, restores NOT NULL and DEFAULT 0 and drops the new columns', async () => {
    await replayRollback(async (tx) => {
      const [row] = await tx.$queryRaw<{ fresh: string; follow: string }[]>`SELECT "default_new_consultation_fee"::text AS fresh, "default_follow_up_fee"::text AS follow FROM "organizations" WHERE "id" = ${ctx.organizationId}::uuid`;
      expect([Number(row.fresh), Number(row.follow)]).toEqual([0, 75]);
      const columns = await tx.$queryRaw<{ column_name: string; is_nullable: string; column_default: string | null }[]>`
        SELECT column_name, is_nullable, column_default FROM information_schema.columns
        WHERE table_name = 'organizations' AND column_name IN ('default_new_consultation_fee', 'default_follow_up_fee', 'billing_confirmed_at')
        ORDER BY column_name`;
      expect(columns.map((col) => [col.column_name, col.is_nullable])).toEqual([['default_follow_up_fee', 'NO'], ['default_new_consultation_fee', 'NO']]);
      expect(columns.every((col) => (col.column_default ?? '').startsWith('0'))).toBe(true);
      const signup = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'pending_signups' AND column_name = 'owner_is_provider'`;
      expect(signup).toHaveLength(0);
    });
    // Rolled back: 049's shape is intact.
    expect((await orgOf(ctx.organizationId)).default_new_consultation_fee).toBeNull();
  });
});
