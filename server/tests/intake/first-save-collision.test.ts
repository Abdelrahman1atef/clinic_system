import app from '../../src/app';
import * as repo from '../../src/modules/intake/intake.repository';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { createAppointment, seedIntakeContext, type IntakeContext } from './fixtures';

/**
 * #642: two first saves of one appointment's intake. The loser is told `null` and reads the winner's row in the transaction it is already in, so the refused
 * insert must not end that transaction - PostgreSQL ends it on the first statement that fails, and a duplicate key caught in JavaScript is one.
 *
 * The write lock keeps the two apart today: a visit started from an appointment shares its care episode. What is held here is the recovery itself, for an
 * appointment that has no episode and for a writer added later.
 */
describe('two first saves of the same intake', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
  });
  afterAll(disconnectDb);

  it('the second reads the first one\'s row, in the same transaction', async () => {
    const appointment = await createAppointment(ctx);
    const row = (pulse: number) => ({ branch_id: ctx.branchId, patient_id: ctx.patientId, appointment_id: appointment.id, recorded_by: ctx.receptionistId, pulse });
    let inserted = () => {};
    let commit = () => {};
    const firstInserted = new Promise<void>((resolve) => { inserted = resolve; });
    const mayCommit = new Promise<void>((resolve) => { commit = resolve; });

    const first = prisma.$transaction(async (tx) => {
      const created = await repo.create(row(70), tx);
      inserted();
      await mayCommit;
      return created;
    });
    await firstInserted;
    const second = prisma.$transaction(async (tx) => ({ created: await repo.create(row(90), tx), found: await repo.findByAppointment(appointment.id, tx) }));
    // Settled apart from being awaited: it is refused while the first one is still being let go.
    const outcome = second.then((value) => ({ value }), (error: Error) => ({ error: error.message }));
    // Let the first go only once the second is waiting for it on the unique index, which is the collision this is about.
    for (let tries = 0; ; tries += 1) {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting > 0) break;
      if (tries > 200) throw new Error('the second save never met the first one');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    commit();

    const winner = await first;
    expect(winner).toMatchObject({ pulse: 70, recorder: { id: ctx.receptionistId } });
    expect(await outcome).toEqual({ value: { created: null, found: expect.objectContaining({ id: winner!.id, pulse: 70 }) } });
    expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(1);
  });
});
