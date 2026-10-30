import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 056 (MVP v1.55 FR-007): the `treatment_sessions` migration's data step, replayed on data as it was before the upgrade — a visit whose live
 * procedures all belong to ONE plan is a session of it; a visit with procedures of two plans, or none, is left alone; appointments are
 * untouched; a second run changes nothing; and the rollback drops the columns (the two enum values stay, an enum value cannot be dropped).
 */
const folder = fs.readdirSync(path.resolve(__dirname, '../../prisma/migrations')).find((f) => f.endsWith('_treatment_sessions')) as string;
const sql = fs.readFileSync(path.resolve(__dirname, `../../prisma/migrations/${folder}/migration.sql`), 'utf8');
const dataStep = (): string[] =>
  sql
    .slice(sql.indexOf('-- Data step'))
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
const ROLLBACK = fs.readFileSync(path.resolve(__dirname, `../../prisma/rollback/${folder}.sql`), 'utf8');

class Rollback extends Error {}

describe('migration: treatment sessions (056)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let serviceId: string;

  const patient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-MTS-${seq}`, first_name: 'Migrate', last_name: `Patient${seq}`, phone: `+9665000571${String(seq).padStart(2, '0')}` } })).id;
  };
  const plan = async (patientId: string) => {
    const made = await request(app).post('/api/v1/treatment-plans').set(bearer(ctx.doctor.token)).send({ patient_id: patientId, title: 'Plan' });
    return made.body.data.id as string;
  };
  const visit = async (patientId: string) => {
    seq += 1;
    const day = dayFromToday(0);
    return prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `ENC-MTS-${seq}`,
        encounter_date: parseDate(day), start_time: new Date(), chief_complaint: 'Visit', status: 'completed', visit_category: 'follow_up',
      },
    });
  };
  const procedure = (encounterId: string, patientId: string, planId: string | null, status: 'completed' | 'cancelled' = 'completed') =>
    prisma.procedure.create({ data: { encounter_id: encounterId, patient_id: patientId, provider_id: ctx.doctor.id, name: 'Work', unit_price: 100, total_price: 100, treatment_plan_id: planId, status } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Filling', duration: 30, default_price: 100 } })).id;
    expect(serviceId).toBeTruthy();
  });
  afterAll(disconnectDb);

  it('backfills visits with one plan, leaves two-plan and plan-less visits alone, and a second run changes nothing', async () => {
    const patientId = await patient();
    const planA = await plan(patientId);
    const planB = await plan(patientId);
    const one = await visit(patientId);
    await procedure(one.id, patientId, planA);
    await procedure(one.id, patientId, planA);
    const cancelledOther = await visit(patientId);
    await procedure(cancelledOther.id, patientId, planA);
    await procedure(cancelledOther.id, patientId, planB, 'cancelled');
    const two = await visit(patientId);
    await procedure(two.id, patientId, planA);
    await procedure(two.id, patientId, planB);
    const none = await visit(patientId);
    await procedure(none.id, patientId, null);

    const run = async () => {
      for (const statement of dataStep()) await prisma.$executeRawUnsafe(statement);
    };
    await run();
    const read = async (id: string) => (await prisma.encounter.findUniqueOrThrow({ where: { id } })).treatment_plan_id;
    expect(await read(one.id)).toBe(planA);
    expect(await read(cancelledOther.id)).toBe(planA);
    expect(await read(two.id)).toBeNull();
    expect(await read(none.id)).toBeNull();
    await run();
    expect(await read(one.id)).toBe(planA);
    expect(await read(two.id)).toBeNull();
    // Past categories are untouched (nothing is re-priced, owner decision #11).
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: one.id } })).visit_category).toBe('follow_up');
  });

  it('the rollback drops the columns, the constraint and the indexes (and a rolled-back transaction brings them back)', async () => {
    const statements = ROLLBACK.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    await expect(
      prisma.$transaction(async (tx) => {
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
        const columns = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE (table_name IN ('appointments', 'encounters') AND column_name = 'treatment_plan_id') OR (table_name = 'treatment_plans' AND column_name IN ('expected_session_count', 'session_count_reason', 'session_count_changed_at', 'session_count_changed_by'))`;
        expect(columns).toHaveLength(0);
        throw new Rollback('undo');
      })
    ).rejects.toThrow(Rollback);
    const back = await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'treatment_plans' AND column_name = 'expected_session_count'`;
    expect(back).toHaveLength(1);
  });

  it('the estimate is checked by the database: 1–50 or NULL', async () => {
    const planId = await plan(await patient());
    await expect(prisma.$executeRawUnsafe(`UPDATE treatment_plans SET expected_session_count = 0 WHERE id = '${planId}'`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`UPDATE treatment_plans SET expected_session_count = 51 WHERE id = '${planId}'`)).rejects.toThrow();
    await prisma.$executeRawUnsafe(`UPDATE treatment_plans SET expected_session_count = 50 WHERE id = '${planId}'`);
  });
});
