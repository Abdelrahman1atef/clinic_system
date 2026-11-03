import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * Audit CLN-05 (D12, MVP v1.61.4): the `perio_bleeding_not_recorded` migration's data step, replayed on exams as they were before the upgrade (bleeding `false`
 * by default everywhere): an exam with no bleeding mark anywhere reads as "not recorded", an exam with a mark keeps its values - and completed exams' stored
 * summaries and stored suggestions are not touched, only the sites change. Then its rollback.
 */
const MIGRATION = '_perio_bleeding_not_recorded';
const migrationSql = (): string => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  const folder = fs.readdirSync(dir).find((f) => f.endsWith(MIGRATION));
  if (!folder) throw new Error('perio_bleeding_not_recorded migration not found');
  return fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8');
};

const statementsOf = (sql: string): string[] =>
  sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean);

/** The data step: every UPDATE of the migration (the ALTERs are already applied to the test database). */
const dataSteps = () => statementsOf(migrationSql()).filter((s) => /^UPDATE\b/i.test(s));

const ROLLBACK_SQL = fs.readFileSync(path.resolve(__dirname, '../../prisma/rollback/20261103120000_perio_bleeding_not_recorded.sql'), 'utf8');

class Rollback extends Error {}

describe('perio_bleeding_not_recorded data step', () => {
  let ctx: PerioContext;
  let seq = 0;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
  });
  afterAll(disconnectDb);

  /** A completed exam of six probed teeth (stored summary + stored suggestion); `marked` puts one bleeding mark on tooth 1. */
  const completedExam = async (marked: boolean) => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PERIO-MIG-${seq}`, first_name: 'Mig', last_name: `${seq}`, phone: `+96650000${5000 + seq}` } });
    const id = (await startExam(app, ctx, patient.id)).body.data.id as string;
    for (const tooth of [1, 2, 3, 5, 6, 7]) await saveTooth(app, ctx.doctorToken, id, tooth, { sites: { mb: { probing_depth: 2, gingival_margin: 0 } } });
    expect((await request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken))).status).toBe(200);
    // As before the upgrade: nothing was ever "not recorded" - every site holds false, the marked tooth holds a true.
    await prisma.perioSite.updateMany({ where: { tooth_reading: { perio_exam_id: id } }, data: { bleeding: false } });
    if (marked) await prisma.perioSite.updateMany({ where: { tooth_reading: { perio_exam_id: id, tooth_number: 1 }, site: 'mb' }, data: { bleeding: true } });
    return id;
  };

  const bleedingOf = async (examId: string) =>
    (await prisma.perioSite.findMany({ where: { tooth_reading: { perio_exam_id: examId } }, select: { bleeding: true } })).map((s) => s.bleeding);
  const storedOf = async (examId: string) => ({
    summary: (await prisma.perioExam.findUniqueOrThrow({ where: { id: examId }, select: { summary: true } })).summary,
    suggested: (await prisma.perioAssessment.findUniqueOrThrow({ where: { perio_exam_id: examId }, select: { suggested: true } })).suggested,
  });
  const runDataSteps = async () => {
    for (const statement of dataSteps()) await prisma.$executeRawUnsafe(statement);
  };

  it('makes the sites of an exam with no bleeding mark "not recorded", leaves an exam with a mark alone, and touches no stored summary or suggestion', async () => {
    expect(dataSteps().length).toBeGreaterThan(0);
    const unmarked = await completedExam(false);
    const marked = await completedExam(true);
    const storedBefore = { unmarked: await storedOf(unmarked), marked: await storedOf(marked) };

    await runDataSteps();

    expect((await bleedingOf(unmarked)).every((b) => b === null)).toBe(true);
    const keep = await bleedingOf(marked);
    expect(keep.filter((b) => b === true)).toHaveLength(1);
    expect(keep.filter((b) => b === false)).toHaveLength(5);
    expect(keep).not.toContain(null);
    expect({ unmarked: await storedOf(unmarked), marked: await storedOf(marked) }).toEqual(storedBefore);
  });

  it('is idempotent: a second run changes nothing', async () => {
    const unmarked = await completedExam(false);
    await runDataSteps();
    const once = await bleedingOf(unmarked);
    await runDataSteps();
    expect(await bleedingOf(unmarked)).toEqual(once);
  });

  it('rolls back to "not recorded reads as no bleeding" (false) and restores the column default and NOT NULL, undone afterwards', async () => {
    const unmarked = await completedExam(false);
    await runDataSteps();
    expect((await bleedingOf(unmarked)).every((b) => b === null)).toBe(true);
    await expect(
      prisma.$transaction(
        async (tx) => {
          for (const statement of statementsOf(ROLLBACK_SQL)) await tx.$executeRawUnsafe(statement);
          const rows = await tx.perioSite.findMany({ where: { tooth_reading: { perio_exam_id: unmarked } }, select: { bleeding: true } });
          expect(rows.every((r) => r.bleeding === false)).toBe(true);
          const column = await tx.$queryRawUnsafe<{ is_nullable: string }[]>(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'perio_sites' AND column_name = 'bleeding'`);
          expect(column[0].is_nullable).toBe('NO');
          throw new Rollback('undo');
        },
        { timeout: 60_000 }
      )
    ).rejects.toBeInstanceOf(Rollback);
    expect((await bleedingOf(unmarked)).every((b) => b === null)).toBe(true);
  });
});
