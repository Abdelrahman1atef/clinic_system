import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 054 (MVP v1.54 FR-009): the `follow_up_policy` migration's data steps, replayed on data as it was before the upgrade — an arrived
 * appointment takes its live visit's category; one without a visit counts as a new consultation only when its check-in invoice has
 * a live consultation line; every counted new consultation takes the clinic's policy of now; the setup stamp where the allowance was
 * chosen — twice, with the same result; and its rollback.
 */
const MIGRATION = '20261030200000_follow_up_policy';
const sql = fs.readFileSync(path.resolve(__dirname, `../../prisma/migrations/${MIGRATION}/migration.sql`), 'utf8');

/** The UPDATE statements from *Data step 1a* up to the index. */
const dataSteps = (): string[] => {
  const body = sql.slice(sql.indexOf('-- Data step 1a'), sql.indexOf('CREATE INDEX'));
  return body
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const runDataSteps = async () => {
  for (const statement of dataSteps()) await prisma.$executeRawUnsafe(statement);
};

const ROLLBACK = fs.readFileSync(path.resolve(__dirname, `../../prisma/rollback/${MIGRATION}.sql`), 'utf8');

class Rollback extends Error {}

describe('migration: follow-up policy (054)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const patient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-MFU-${seq}`, first_name: 'Migrate', last_name: `Patient${seq}`, phone: `+9665000542${String(seq).padStart(2, '0')}` } })).id;
  };

  const arrived = async (patientId: string, daysAgo: number, status: 'completed' | 'checked_in' | 'scheduled' = 'completed') => {
    seq += 1;
    const day = dayFromToday(-daysAgo);
    return prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, appointment_number: `APT-MFU-${seq}`,
        date: parseDate(day), start_time: '09:00', end_time: '09:30', duration: 30, status, check_in_time: status === 'scheduled' ? null : new Date(`${day}T06:00:00.000Z`),
      },
    });
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('backfills the category and the policy snapshot, stamps the setup, and a second run changes nothing', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 21, free_follow_ups: 2, follow_up_policy_confirmed_at: null } });

    // 1) arrived with a live visit → the visit's category
    const withVisit = await arrived(await patient(), 5);
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: withVisit.patient_id, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: 'ENC-MFU-1',
        appointment_id: withVisit.id, encounter_date: withVisit.date, start_time: new Date(), chief_complaint: 'Review', status: 'completed', visit_category: 'follow_up',
      },
    });
    // 2) arrived without a visit, its check-in invoice charges a consultation → a new consultation
    const paidPatient = await patient();
    const today = await createAppointment(ctx, { status: 'scheduled', patientId: paidPatient, startTime: '10:00' });
    expect((await request(app).post(`/api/v1/appointments/${today.id}/invoice`).set(bearer(ctx.receptionist.token)).send({})).status).toBe(201);
    await prisma.appointment.update({ where: { id: today.id }, data: { status: 'checked_in', check_in_time: new Date() } });
    // 3) arrived without a visit or an invoice → not counted; 4) never arrived → untouched
    const bare = await arrived(await patient(), 4);
    const booked = await arrived(await patient(), -2, 'scheduled');

    await runDataSteps();
    const read = async (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });
    expect(await read(withVisit.id)).toMatchObject({ visit_category: 'follow_up', follow_up_window_days_snapshot: null });
    expect(await read(today.id)).toMatchObject({ visit_category: 'new_consultation', follow_up_window_days_snapshot: 21, free_follow_ups_snapshot: 2 });
    expect((await read(bare.id)).visit_category).toBeNull();
    expect((await read(booked.id)).visit_category).toBeNull();
    const stamp = (await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_policy_confirmed_at;
    expect(stamp).not.toBeNull();

    await runDataSteps();
    expect(await read(today.id)).toMatchObject({ visit_category: 'new_consultation', follow_up_window_days_snapshot: 21, free_follow_ups_snapshot: 2 });
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_policy_confirmed_at).toEqual(stamp);
  });

  it('a clinic that never chose the allowance (NULL) is not stamped', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: null, follow_up_policy_confirmed_at: null } });
    await runDataSteps();
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).follow_up_policy_confirmed_at).toBeNull();
  });

  it('the rollback drops the columns and the index (and the schema comes back with a rolled-back transaction)', async () => {
    const statements = ROLLBACK.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    await expect(
      prisma.$transaction(async (tx) => {
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
        const columns = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'appointments' AND column_name IN ('visit_category', 'follow_up_window_days_snapshot', 'free_follow_ups_snapshot')`;
        expect(columns).toHaveLength(0);
        const org = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'follow_up_policy_confirmed_at'`;
        expect(org).toHaveLength(0);
        throw new Rollback('undo');
      })
    ).rejects.toThrow(Rollback);
    const back = await prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'appointments' AND column_name = 'visit_category'`;
    expect(back).toHaveLength(1);
  });
});
