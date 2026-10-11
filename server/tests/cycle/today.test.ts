import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { cancelVisit, createAppointment, dayFromToday, seedCycleContext, startVisit, today, type CycleContext } from './fixtures';

interface Card {
  appointment: { id: string; appointment_number: string; status: string; start_time: string; end_time: string; type: string; check_in_time: string | null };
  patient: { id: string; name: string; name_ar: string | null; patient_number: string; alert_flags: Record<string, boolean>; photo_url: string | null; nationality: string | null };
  provider: { id: string; name: string };
  room: { id: string; name: string } | null;
  encounter: { id: string; status: string; start_time: string } | null;
  has_intake: boolean;
}

/**
 * 021 US3 (FR-017–FR-019; MVP v1.16 §8 rule 18, research R10): the Today board — the day's appointments of a branch
 * as cards with the patient, provider, room, check-in, the visit's status and start, and whether an intake exists.
 */
describe('GET /appointments/today', () => {
  let ctx: CycleContext;
  const ids = {} as Record<string, string>;
  const board = (token: string, query = '') => request(app).get(`/api/v1/appointments/today${query}`).set(bearer(token));
  const cardOf = (cards: Card[], id: string) => cards.find((c) => c.appointment.id === id) as Card;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const room = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Chair 1', code: 'C1' } });
    ids.scheduled = (await createAppointment(ctx, { status: 'scheduled', startTime: '09:00', roomId: room.id })).id;
    ids.confirmed = (await createAppointment(ctx, { status: 'confirmed', startTime: '09:30', patientId: ctx.otherPatientId })).id;
    ids.waiting = (await createAppointment(ctx, { status: 'checked_in', startTime: '10:00', checkInTime: new Date(Date.now() - 25 * 60_000) })).id;
    const chair = await createAppointment(ctx, { status: 'checked_in', startTime: '10:30', patientId: ctx.otherPatientId });
    ids.chair = chair.id;
    ids.chairVisit = (await startVisit(app, ctx.doctor.token, { appointment_id: chair.id })).id;
    ids.done = (await createAppointment(ctx, { status: 'completed', startTime: '11:00' })).id;
    ids.noShow = (await createAppointment(ctx, { status: 'no_show', startTime: '11:30' })).id;
    ids.cancelled = (await createAppointment(ctx, { status: 'cancelled', startTime: '12:00' })).id;
    ids.other = (await createAppointment(ctx, { status: 'scheduled', startTime: '08:30', providerId: ctx.otherDoctor.id, patientId: ctx.otherPatientId })).id;
    // Not on the board: another day, another branch.
    await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(1) });
    const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } });
    ids.north = (await createAppointment(ctx, { status: 'scheduled', branchId: north.id })).id;
    ids.northBranch = north.id;
    // The waiting patient's intake was recorded at the desk.
    await prisma.visitIntake.create({ data: { branch_id: ctx.branchId, patient_id: ctx.patientId, appointment_id: ids.waiting, pulse: 72, recorded_by: ctx.receptionist.id } });
  });
  afterAll(disconnectDb);

  it('answers the branch\'s appointments of today as cards, earliest first, with every status', async () => {
    const res = await board(ctx.ownerToken);
    expect(res.status).toBe(200);
    const data = res.body.data as { date: string; branch_id: string; holiday: unknown; providers: { id: string; name: string }[]; cards: Card[] };
    expect(data.date).toBe(today());
    expect(data.branch_id).toBe(ctx.branchId);
    expect(data.holiday).toBeNull();
    expect(data.cards.map((c) => c.appointment.id)).toEqual([ids.other, ids.scheduled, ids.confirmed, ids.waiting, ids.chair, ids.done, ids.noShow, ids.cancelled]);
    expect(data.cards.map((c) => c.appointment.status)).toEqual(['scheduled', 'scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'no_show', 'cancelled']);
    expect(data.providers.map((p) => p.id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
  });

  it('carries the patient with alert flags, the provider, the room, check-in, the visit and the intake flag', async () => {
    const cards = (await board(ctx.ownerToken)).body.data.cards as Card[];
    const first = cardOf(cards, ids.scheduled);
    expect(first.patient).toEqual({
      id: ctx.patientId, name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-CYC-1',
      alert_flags: { allergies: true, chronic: false, medications: true, no_show: true },
      // 021 US18 (contracts/endpoints.md): the card's photo and nationality, for the pre-visit panel.
      photo_url: null, nationality: null,
      // 026 US5: the fixture patient is written straight to the database without date_of_birth/gender, so it is
      // genuinely incomplete — not a stand-in value, the same flag a real incompletely-imported patient would show.
      details_incomplete: true,
    });
    expect(first.provider).toMatchObject({ id: ctx.doctor.id, name: 'doctor User' });
    expect(first.room).toMatchObject({ name: 'Chair 1' });
    expect(first.appointment).toMatchObject({ start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null });
    expect(first.encounter).toBeNull();
    expect(first.has_intake).toBe(false);

    const waiting = cardOf(cards, ids.waiting);
    expect(waiting.has_intake).toBe(true);
    expect(waiting.appointment.check_in_time).toBeTruthy();
    expect(cardOf(cards, ids.confirmed).patient.alert_flags).toEqual({ allergies: false, chronic: false, medications: false, no_show: false });

    const chair = cardOf(cards, ids.chair);
    expect(chair.encounter).toMatchObject({ id: ids.chairVisit, status: 'in_progress' });
    expect(new Date(chair.encounter!.start_time).getTime()).toBeLessThanOrEqual(Date.now());
    expect(cards.every((c) => c.room === null || typeof c.room.name === 'string')).toBe(true);
  });

  it('narrows to one provider on request, and to the doctor\'s own appointments whatever they ask (own scope)', async () => {
    const filtered = (await board(ctx.ownerToken, `?provider_id=${ctx.otherDoctor.id}`)).body.data.cards as Card[];
    expect(filtered.map((c) => c.appointment.id)).toEqual([ids.other]);

    const own = await board(ctx.doctor.token);
    expect(own.status).toBe(200);
    const ownCards = own.body.data.cards as Card[];
    expect(ownCards.length).toBe(7);
    expect(ownCards.every((c) => c.provider.id === ctx.doctor.id)).toBe(true);
    expect(own.body.data.providers.map((p: { id: string }) => p.id)).toEqual([ctx.doctor.id]);

    const asked = (await board(ctx.doctor.token, `?provider_id=${ctx.otherDoctor.id}`)).body.data.cards as Card[];
    expect(asked.every((c) => c.provider.id === ctx.doctor.id)).toBe(true);
  });

  it('shows the receptionist the whole branch (no visit content beyond status and start)', async () => {
    const res = await board(ctx.receptionist.token);
    expect(res.status).toBe(200);
    const cards = res.body.data.cards as Card[];
    expect(cards).toHaveLength(8);
    expect(Object.keys(cardOf(cards, ids.chair).encounter as object).sort()).toEqual(expect.arrayContaining(['id', 'start_time', 'status']));
  });

  it('refuses a caller without appointments:read (403)', async () => {
    expect((await board(ctx.accountant.token)).status).toBe(403);
  });

  it('reads another date and another branch of the organisation; refuses a foreign branch and bad input', async () => {
    const tomorrow = await board(ctx.ownerToken, `?date=${dayFromToday(1)}`);
    expect(tomorrow.body.data.date).toBe(dayFromToday(1));
    expect(tomorrow.body.data.cards).toHaveLength(1);

    const north = await board(ctx.ownerToken, `?branch_id=${ids.northBranch}`);
    expect(north.body.data.cards.map((c: Card) => c.appointment.id)).toEqual([ids.north]);

    expect((await board(ctx.ownerToken, '?branch_id=00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await board(ctx.ownerToken, '?date=tomorrow')).status).toBe(400);
    expect((await board(ctx.ownerToken, '?provider_id=nope')).status).toBe(400);
  });

  it('follows a cancelled visit: the card is waiting again with no visit', async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: '13:00' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    expect(cardOf((await board(ctx.ownerToken)).body.data.cards, appointment.id).appointment.status).toBe('in_progress');
    await cancelVisit(app, ctx.doctor.token, visit.id);
    const card = cardOf((await board(ctx.ownerToken)).body.data.cards, appointment.id);
    expect(card.appointment.status).toBe('checked_in');
    expect(card.encounter).toBeNull();
  });

  it('flags a holiday and still lists the day\'s appointments', async () => {
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'National Day', date: parseDate(today()) } });
    const res = await board(ctx.ownerToken);
    expect(res.body.data.holiday).toEqual({ name: 'National Day' });
    expect(res.body.data.cards.length).toBeGreaterThan(0);
  });
});
