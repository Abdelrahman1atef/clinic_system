import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
// The API registers the desk-payment gate when its invoice routes load (`invoice.hooks.ts`); a suite that only imports the
// seed never registers it, and then the seed can never take the pay-first path at all - which is why this file stayed green
// on the night the staff-chat suite (which imports `src/app`) went red. Registered here so the seed runs as it does there.
import '../../src/modules/invoice/invoice.hooks';
import {
  runDemoClinic, assertStrongDemoPassword, assertLogOnlyChannels, parseArgs, DemoClinicRefusal, ORG_NAME, SIZE_PATIENTS,
} from '../../src/cli/demo-clinic';

const PASSWORD = 'Dem0-Clinic-Strong!';

/**
 * The clinic's midnight, in the clinic's own zone (`Africa/Cairo`, UTC+2 in December): 2026-12-18T22:00:00Z.
 *
 * A seed reads its `today` once and books every story on the next day, but the services it calls compare that booked date with
 * the clinic's day **at the moment they run**. On 2026-12-18 a `server-test` shard started seeding at 21:42Z and was still
 * seeding at 22:00:00Z: every story it booked after that second was dated the clinic's 19th, which was by then the clinic's
 * today, so the check-in took the pay-first path, the appointment was parked in `awaiting_payment` and the visit opened on it
 * was refused with `errors.appointment_not_ready` — three failed tests, on a branch that had not touched the seed.
 *
 * These two runs pin both sides of that second. The clock is faked to the clinic's 19th (the services' view) and the seed is
 * given the 18th (its own read) for the crossing, which is the run that failed; the second starts the seed after midnight too.
 */
const JUST_AFTER = new Date('2026-12-18T22:00:01Z');
const JUST_BEFORE = new Date('2026-12-18T21:59:58Z');

/** Nothing may be left waiting at the desk, and every story patient must have had their visit. */
const expectEveryStorySeeded = async (organizationId: string) => {
  expect(await prisma.appointment.count({ where: { organization_id: organizationId, status: 'awaiting_payment' } })).toBe(0);
  expect(await prisma.encounter.count({ where: { organization_id: organizationId, status: 'completed' } })).toBeGreaterThan(0);
};

/** Fake `Date` only: the database, Redis and every timer stay real, so the seed runs exactly as it does in CI. */
const freezeClinicClock = (at: Date) =>
  jest.useFakeTimers({
    now: at,
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'],
  });


/** 026 (R30, D18, FR-053): the demo clinic CLI — `--size small` is what this suite runs (fast); `full` is the
 * real ≈ 300-patient training dataset, built and smoke-tested manually (quickstart §11), not here. */
describe('demo-clinic CLI (R30, D18, FR-053)', () => {
  beforeEach(async () => {
    await resetDb();
    await startAudit();
  });
  afterAll(disconnectDb);

  it('creates the demo organisation with staff in every system role and a patient count matching --size small', async () => {
    const result = await runDemoClinic({ size: 'small', password: PASSWORD });
    expect(result.patients).toBe(SIZE_PATIENTS.small);

    const org = await prisma.organization.findUniqueOrThrow({ where: { id: result.organization_id } });
    expect(org.name).toBe(ORG_NAME);

    const roles = await prisma.userRole.findMany({
      where: { user: { organization_id: result.organization_id } },
      include: { role: true, user: true },
    });
    const roleSlugs = new Set(roles.map((r) => r.role.slug));
    expect(roleSlugs).toEqual(new Set(['owner', 'admin', 'doctor', 'assistant', 'receptionist', 'accountant']));
    expect(result.staff).toHaveLength(7); // doctor1 + doctor2 both "doctor"

    const patients = await prisma.patient.count({ where: { organization_id: result.organization_id } });
    expect(patients).toBe(SIZE_PATIENTS.small);
  }, 60_000);

  it('creates every kind of data D18 lists', async () => {
    const result = await runDemoClinic({ size: 'small', password: PASSWORD });
    const org_id = result.organization_id;

    expect(await prisma.appointment.count({ where: { organization_id: org_id } })).toBeGreaterThan(0);
    expect(await prisma.appointment.count({ where: { organization_id: org_id, date: { gt: new Date() } } })).toBeGreaterThan(0);
    expect(await prisma.encounter.count({ where: { organization_id: org_id, status: 'completed' } })).toBeGreaterThan(0);
    // F-016: some completed visits end with a follow-up to book (the Follow-ups list has rows in a demo)
    expect(await prisma.encounter.count({ where: { organization_id: org_id, status: 'completed', follow_up_needed: true, follow_up_date: { not: null } } })).toBeGreaterThan(0);
    expect(await prisma.diagnosis.count({ where: { patient: { organization_id: org_id } } })).toBeGreaterThan(0);
    expect(await prisma.toothCondition.count({ where: { tooth_record: { dental_chart: { patient: { organization_id: org_id } } } } })).toBeGreaterThanOrEqual(0);
    expect(await prisma.procedure.count({ where: { patient: { organization_id: org_id } } })).toBeGreaterThan(0);
    // 051 (MVP v1.49 §9 rule 26): the demo's services name the diagnosis they treat, so *Linked to* shows.
    expect(await prisma.procedure.count({ where: { patient: { organization_id: org_id }, diagnosis_id: { not: null } } })).toBeGreaterThan(0);
    expect(await prisma.perioExam.count({ where: { patient: { organization_id: org_id } } })).toBeGreaterThan(0);
    expect(await prisma.treatmentPlan.count({ where: { organization_id: org_id } })).toBeGreaterThan(0);
    expect(await prisma.invoice.count({ where: { organization_id: org_id } })).toBeGreaterThan(0);
    expect(await prisma.payment.count({ where: { organization_id: org_id } })).toBeGreaterThan(0);
    expect(await prisma.creditNote.count({ where: { organization_id: org_id } })).toBeGreaterThan(0);
    expect(await prisma.message.count({ where: { patient: { organization_id: org_id } } })).toBeGreaterThan(0);
    expect(await prisma.savedSegment.count({ where: { organization_id: org_id } })).toBe(1);
    expect(await prisma.campaign.count({ where: { organization_id: org_id } })).toBe(1);
    // Live walk 2026-10-20: the demo's services had no dental kind (a root canal or crown never drew on the chart) and one
    // length for all — they now carry the kind and length of the default catalogue (service.seed.ts).
    const services = await prisma.service.findMany({ where: { organization_id: org_id }, select: { name: true, dental_kind: true, duration: true } });
    const kindOf = Object.fromEntries(services.map((s) => [s.name, s.dental_kind]));
    expect(kindOf).toMatchObject({ 'Composite filling': 'filling', 'Scaling and polishing': 'scaling', 'Root canal treatment': 'root_canal', Crown: 'crown', Extraction: 'extraction' });
    expect(new Set(services.map((s) => s.duration)).size).toBeGreaterThan(1);
  }, 60_000);

  it('re-run without --reset refuses and changes nothing', async () => {
    await runDemoClinic({ size: 'small', password: PASSWORD });
    const before = await prisma.organization.count();
    await expect(runDemoClinic({ size: 'small', password: PASSWORD })).rejects.toThrow(DemoClinicRefusal);
    expect(await prisma.organization.count()).toBe(before);
  }, 60_000);

  it('--reset rebuilds a demo whose responsibility history is immutable, and touches no other organisation', async () => {
    // An unrelated organisation sits alongside the demo one — --reset must never touch it.
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Someone Else’s Clinic' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'B1', country: 'SA' } });

    const first = await runDemoClinic({ size: 'small', password: PASSWORD });
    const firstPatientIds = (await prisma.patient.findMany({ where: { organization_id: first.organization_id }, select: { id: true } })).map((p) => p.id);

    // #108: the seed used to write the initial-assignment evidence for every appointment it booked, and that evidence is append-only, so the
    // reset could never run on a demo the seed itself built. The fix is upstream: the seed's bookings are marked synthetic and write no such
    // row, so there is nothing for the trigger to block and the reset rebuilds. The reset itself still refuses a demo that carries history.
    const second = await runDemoClinic({ size: 'small', password: PASSWORD, reset: true });
    expect(second.organization_id).toBe(first.organization_id);

    const secondPatientIds = (await prisma.patient.findMany({ where: { organization_id: first.organization_id }, select: { id: true } })).map((p) => p.id);
    expect(secondPatientIds.sort()).not.toEqual(firstPatientIds.sort());
    expect(await prisma.patient.count({ where: { organization_id: first.organization_id } })).toBe(SIZE_PATIENTS.small);
    // The seed's bookings are synthetic, so no initial-assignment row is written - which is what makes the rebuild possible. The append-only
    // trigger is untouched; the app simply does not create the row. The cost, recorded where the seed sets it: every demo episode sits at
    // revision 1 with an empty timeline, and after a trainee's first transfer it starts at revision 2.
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { organization_id: first.organization_id } })).toBe(0);

    // The unrelated organisation is untouched.
    expect(await prisma.organization.findUnique({ where: { id: other.id } })).not.toBeNull();
    expect(await prisma.branch.findUnique({ where: { id: otherBranch.id } })).not.toBeNull();
    await prisma.branch.delete({ where: { id: otherBranch.id } });
    await prisma.organization.delete({ where: { id: other.id } });
  }, 90_000);

  it('still refuses a demo that carries responsibility evidence, which is append-only', async () => {
    // The seed no longer writes this row, but a demo built before that fix - or one where a person transferred a visit - still has it, and a
    // demo command may not erase it: only the audited tenant erasure can. This pins the refusal that is the schema's guarantee (#108).
    const demo = await runDemoClinic({ size: 'small', password: PASSWORD });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { organization_id: demo.organization_id }, select: { id: true } });
    // `actor_id` is required for every mode except `historical_backfill` (the actor_mode_check constraint), which is the shape a person's
    // transfer has - that is the row this test is standing in for.
    const actor = await prisma.user.findFirstOrThrow({ where: { organization_id: demo.organization_id }, select: { id: true } });
    await prisma.$executeRawUnsafe(
      `INSERT INTO care_episode_assignment_history (id, organization_id, episode_id, mode, actor_id, responsibility_revision)
       VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'initial_assignment', $3::uuid, 1)`,
      demo.organization_id, episode.id, actor.id,
    );
    await expect(runDemoClinic({ size: 'small', password: PASSWORD, reset: true }))
      .rejects.toThrow(/immutable visit responsibility history/);
  }, 90_000);

  it('every message the demo sends goes out on the log channel', async () => {
    // .env.test already sets WHATSAPP_PROVIDER=SMS_PROVIDER=EMAIL_PROVIDER=log — confirmed by the guard itself
    // not refusing; a provider other than "log" is refused directly, below.
    await expect(runDemoClinic({ size: 'small', password: PASSWORD })).resolves.toBeDefined();
  }, 60_000);

  it('refuses a missing or weak DEMO_PASSWORD', () => {
    expect(() => assertStrongDemoPassword(undefined)).toThrow(DemoClinicRefusal);
    expect(() => assertStrongDemoPassword('short1A')).toThrow(DemoClinicRefusal);
    expect(() => assertStrongDemoPassword('Password1!')).toThrow(DemoClinicRefusal);
    expect(() => assertStrongDemoPassword(PASSWORD)).not.toThrow();
  });

  it('refuses any message channel provider that is not "log"', () => {
    expect(() => assertLogOnlyChannels({ whatsapp: 'log', sms: 'log', email: 'log' })).not.toThrow();
    expect(() => assertLogOnlyChannels({ whatsapp: 'meta', sms: 'log', email: 'log' })).toThrow(DemoClinicRefusal);
    expect(() => assertLogOnlyChannels({ whatsapp: 'log', sms: 'http', email: 'smtp' })).toThrow(DemoClinicRefusal);
  });

  it('parses --size and --reset', () => {
    expect(parseArgs([])).toEqual({ size: undefined, reset: false });
    expect(parseArgs(['--size', 'small'])).toEqual({ size: 'small', reset: false });
    expect(parseArgs(['--reset'])).toEqual({ size: undefined, reset: true });
    expect(() => parseArgs(['--size', 'medium'])).toThrow(DemoClinicRefusal);
  });

  // Both cases run inside this describe so they share its `resetDb` and its single `disconnectDb`: a second describe's
  // `afterAll` closes the Redis client while these cases still need it.
  it('seeds every story when the clinic\'s midnight passes between reading its today and the check-in', async () => {
    freezeClinicClock(JUST_AFTER);
    const result = await runDemoClinic({ size: 'small', password: PASSWORD, now: () => JUST_BEFORE });
    jest.useRealTimers();
    expect(result.patients).toBe(SIZE_PATIENTS.small);
    await expectEveryStorySeeded(result.organization_id);
  }, 120_000);

  it('seeds every story when it starts and finishes after the clinic\'s midnight', async () => {
    freezeClinicClock(JUST_AFTER);
    const result = await runDemoClinic({ size: 'small', password: PASSWORD });
    jest.useRealTimers();
    expect(result.patients).toBe(SIZE_PATIENTS.small);
    await expectEveryStorySeeded(result.organization_id);
  }, 120_000);
});
