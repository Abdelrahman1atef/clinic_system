import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { logger } from '../../src/config/logger';
import { followUpSources, registerFollowUpSource, type FollowUpRow, type FollowUpSource } from '../../src/modules/follow-up/follow-up.sources';
import { clearVisits, createVisit, dayFromToday, listFollowUps, rowsOf, seedIntakeContext, today, type IntakeContext } from './fixtures';

/** 020 research R7 / R11: the list is built from registered sources, so a later feature (021: recall) adds rows without editing the module. */
describe('follow-up sources', () => {
  let ctx: IntakeContext;
  const cleanups: (() => void)[] = [];

  const recallRow = (id: string, date: string | null, firstName: string, booked = false): FollowUpRow => ({
    kind: 'recall',
    id,
    follow_up_date: date,
    follow_up_notes: 'Six-month recall',
    overdue: !!date && date < today(),
    patient: { id: ctx.otherPatientId, patient_number: 'P-INT-2', first_name: firstName, last_name: 'Recall', first_name_ar: null, last_name_ar: null, phone: '+966500003002' },
    provider: { id: ctx.doctorId, first_name: 'doctor', last_name: 'User' },
    booking: booked ? { appointment_id: '00000000-0000-4000-8000-0000000000aa', date: dayFromToday(1), start_time: '09:00' } : null,
  });

  const register = (source: FollowUpSource) => cleanups.push(registerFollowUpSource(source));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
  });
  afterAll(disconnectDb);
  beforeEach(clearVisits);
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    jest.restoreAllMocks();
  });

  it('starts with the built-in follow_up source, 021 US11\'s recall source and 038\'s biopsy source', () => {
    expect(followUpSources().map((s) => s.kind)).toEqual(['follow_up', 'recall', 'biopsy']);
  });

  it('merges a second source, sorts its rows with the built-in ones and paginates them together', async () => {
    const early = await createVisit(ctx, { followUpDate: dayFromToday(2) });
    const late = await createVisit(ctx, { patientId: ctx.otherPatientId, providerId: ctx.otherDoctorId, followUpDate: dayFromToday(8) });
    const load = jest.fn(async () => [recallRow('recall-late', dayFromToday(12), 'Yara'), recallRow('recall-mid', dayFromToday(5), 'Bilal'), recallRow('recall-none', null, 'Nada')]);
    register({ kind: 'recall', load });

    const all = await rowsOf(app, ctx.receptionistToken);
    expect(all.map((r) => r.id)).toEqual([early.id, 'recall-mid', late.id, 'recall-late', 'recall-none']);
    expect(all.map((r) => r.kind)).toEqual(['follow_up', 'recall', 'follow_up', 'recall', 'recall']);

    const page = await listFollowUps(app, ctx.receptionistToken, '?skip=1&take=2');
    expect(page.body.data).toMatchObject({ total: 5, skip: 1, take: 2 });
    expect((page.body.data.items as { id: string }[]).map((r) => r.id)).toEqual(['recall-mid', late.id]);

    // The source gets the query, the actor and the scope the built-in source gets.
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({ older: false, today: today() }),
      expect.objectContaining({ organization_id: ctx.organizationId, id: ctx.receptionistId }),
      'all'
    );
  });

  it('applies not_booked to every source', async () => {
    await createVisit(ctx, { followUpDate: dayFromToday(2) });
    register({ kind: 'recall', load: async () => [recallRow('recall-booked', dayFromToday(3), 'Bilal', true), recallRow('recall-open', dayFromToday(4), 'Nada')] });
    expect((await rowsOf(app, ctx.receptionistToken)).length).toBe(3);
    const open = await rowsOf(app, ctx.receptionistToken, '?not_booked=true');
    expect(open.map((r) => r.id)).toContain('recall-open');
    expect(open.map((r) => r.id)).not.toContain('recall-booked');
    expect(open.length).toBe(2);
  });

  it('hands an own-scope caller\'s id to the sources as the provider filter', async () => {
    const load = jest.fn(async () => [] as FollowUpRow[]);
    register({ kind: 'recall', load });
    await rowsOf(app, ctx.doctorToken, `?provider_id=${ctx.otherDoctorId}&older=true`);
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ provider_id: ctx.doctorId, older: true }), expect.objectContaining({ id: ctx.doctorId }), 'own');
  });

  it('logs a source that throws and still answers with the other rows', async () => {
    const visit = await createVisit(ctx);
    const logged = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    register({
      kind: 'broken',
      load: async () => {
        throw new Error('recall table is missing');
      },
    });
    const res = await listFollowUps(app, ctx.receptionistToken);
    expect(res.status).toBe(200);
    expect((res.body.data.items as { id: string }[]).map((r) => r.id)).toEqual([visit.id]);
    expect(logged).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: 'broken', error: 'recall table is missing' }));
  });

  it('replaces a source registered again under the same kind, and removes it with the returned function', () => {
    const first: FollowUpSource = { kind: 'recall', load: async () => [] };
    const second: FollowUpSource = { kind: 'recall', load: async () => [] };
    const removeFirst = registerFollowUpSource(first);
    const removeSecond = registerFollowUpSource(second);
    expect(followUpSources().filter((s) => s.kind === 'recall')).toEqual([second]);
    removeFirst();
    expect(followUpSources().filter((s) => s.kind === 'recall')).toEqual([second]);
    removeSecond();
    expect(followUpSources().map((s) => s.kind)).toEqual(['follow_up', 'biopsy']);
  });
});
