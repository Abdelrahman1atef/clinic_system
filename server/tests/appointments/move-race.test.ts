import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import * as repo from '../../src/modules/appointment/appointment.repository';

/**
 * Audit 2026-10-19 (AUD-13; spec §8 rule 2, §21 cases 1 and 8): `PUT /appointments/:id` checked its conflicts and then
 * wrote with no lock — a booking landing between the check and the write double-booked the provider — and the optimistic
 * lock compared `updated_at` before an unconditional write. A move now takes the booking lock of its target provider-day
 * and checks again inside it; every write is conditional on the row it read. The interleavings are forced, not timed.
 */
describe('moving appointments at the same time (audit AUD-13)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let provider: { id: string };
  const sunday = nextDate(0);

  const otherPatient = async () =>
    (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-RACE-${Math.random().toString(36).slice(2, 7)}`, first_name: 'Omar', last_name: 'Saleh', phone: '+966500002000' } })).id;
  const book = (start_time: string, patient_id: string) =>
    request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id, provider_id: provider.id, date: sunday, start_time });
  // 079: a guarded write names the version it read. Read straight from the row (not through the repository) so the spies below see only the request's own read.
  const version = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { id } })).updated_at.toISOString();
  const move = async (id: string, body: Record<string, unknown>) =>
    request(app).put(`/api/v1/appointments/${id}`).set(bearer(token)).send({ expected_updated_at: await version(id), ...body });
  const liveAt = (start_time: string) => prisma.appointment.count({ where: { provider_id: provider.id, date: new Date(`${sunday}T00:00:00Z`), start_time, status: { in: ['scheduled', 'confirmed'] } } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    provider = await seedProvider(app, ctx);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  it('refuses a move when a booking took the slot between its check and its write', async () => {
    const a = (await book('09:00', patientId)).body.data as { id: string };
    const other = await otherPatient();
    const real = repo.findProviderBookings;
    let landed = false;
    jest.spyOn(repo, 'findProviderBookings').mockImplementation((async (...args: Parameters<typeof real>) => {
      // The move's own conflict check (outside any transaction): right after it read the bookings, someone books the slot.
      const isMoveCheck = !landed && args[3] === undefined && /conflictKey/.test(new Error().stack ?? '');
      const result = await real(...args);
      if (isMoveCheck) {
        landed = true;
        expect((await book('11:00', other)).status).toBe(201);
      }
      return result;
    }) as never);
    const res = await move(a.id, { start_time: '11:00' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.provider_double_booked'));
    expect(await liveAt('11:00')).toBe(1);
  });

  it('lets only one of two moves into the same free slot through', async () => {
    const a = (await book('09:30', patientId)).body.data as { id: string };
    const b = (await book('10:00', await otherPatient())).body.data as { id: string };
    const [first, second] = await Promise.all([move(a.id, { start_time: '11:30' }), move(b.id, { start_time: '11:30' })]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await liveAt('11:30')).toBe(1);
  });

  it('refuses a change computed from a row someone else changed meanwhile (409 stale_write)', async () => {
    const a = (await book('10:30', await otherPatient())).body.data as { id: string };
    const real = repo.findById;
    jest.spyOn(repo, 'findById').mockImplementationOnce((async (...args: Parameters<typeof real>) => {
      const row = await real(...args);
      await prisma.appointment.update({ where: { id: a.id }, data: { notes: 'Changed by a colleague' } }); // lands after the read
      return row;
    }) as never);
    const res = await move(a.id, { notes: 'Mine' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.stale_write'));
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).notes).toBe('Changed by a colleague');
  });
});
