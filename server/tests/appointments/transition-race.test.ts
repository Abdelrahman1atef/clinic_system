import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import * as repo from '../../src/modules/appointment/appointment.repository';

/**
 * Live walk 2026-10-20 (spec §8 transitions, §21 case 4): a status change checked the status it read and then wrote
 * unconditionally, and *No-show* raised the patient's no-show count in a separate write — a double click counted one
 * no-show twice (three counts flag the patient), and a cancel could overwrite a check-in made meanwhile. A transition
 * now writes only while the appointment still has the status it was read with (else 409 `errors.stale_update`), and the
 * count moves in the same transaction. The interleaving is forced, not timed.
 */
describe('appointment status changes at the same time (live walk)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let provider: { id: string };
  const sunday = nextDate(0);

  const book = (start_time: string) =>
    request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: sunday, start_time });
  // 046 (MVP v1.44 §8 rules 28–29): these appointments are booked on later days — check-in and no-show confirm the early action.
  const act = (id: string, action: string, body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/appointments/${id}/${action}`).set(bearer(token)).send(['check-in', 'no-show'].includes(action) ? { early: true, ...body } : body);
  const noShows = async () => (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).no_show_count;

  /** The next transition's read of `id` lets `meanwhile` finish before the transition goes on with what it read. */
  const interleave = (id: string, meanwhile: () => Promise<void>) => {
    const real = repo.findById;
    let done = false;
    jest.spyOn(repo, 'findById').mockImplementation((async (...args: Parameters<typeof real>) => {
      const row = await real(...args);
      if (!done && args[0] === id) {
        done = true;
        await meanwhile();
      }
      return row;
    }) as never);
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    provider = await seedProvider(app, ctx);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(disconnectDb);

  it('counts one no-show once when it is marked twice at the same time', async () => {
    const a = (await book('09:00')).body.data as { id: string };
    const before = await noShows();
    interleave(a.id, async () => {
      expect((await act(a.id, 'no-show')).status).toBe(200);
    });
    const late = await act(a.id, 'no-show');
    expect(late.status).toBe(409);
    expect(late.body.message).toBe(msg('errors.stale_update'));
    expect(await noShows()).toBe(before + 1);
  });

  it('does not cancel an appointment that was checked in after it was read', async () => {
    const a = (await book('10:00')).body.data as { id: string };
    interleave(a.id, async () => {
      expect((await act(a.id, 'check-in')).status).toBe(200);
    });
    const res = await request(app).delete(`/api/v1/appointments/${a.id}`).set(bearer(token)).send({ cancellation_reason: 'Patient called' });
    expect(res.status).toBe(409);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('checked_in');
  });
});
