import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Card {
  appointment: { id: string; status: string };
  provider: { id: string };
  visit_category: 'new_consultation' | 'follow_up' | 'treatment_session' | null;
}

interface Stats {
  booked: number;
  awaiting_payment: number;
  waiting: number;
  in_chair: number;
  done: number;
  no_show: number;
  new_consultations: number;
  follow_ups: number;
  treatment_sessions: number;
}

/**
 * What the dashboard's figures must say for a board (FR-105): every appointment of the day that still stands is booked
 * (all but the cancelled ones); waiting, in the chair, done and no-show follow the board's groups; the booked ones split
 * into new consultations and follow-ups by the card's visit category.
 */
const countsOf = (cards: Card[]): Stats => {
  const booked = cards.filter((c) => c.appointment.status !== 'cancelled');
  const status = (s: string) => cards.filter((c) => c.appointment.status === s).length;
  return {
    booked: booked.length,
    awaiting_payment: status('awaiting_payment'),
    waiting: status('checked_in'),
    in_chair: status('in_progress'),
    done: status('completed'),
    no_show: status('no_show'),
    new_consultations: booked.filter((c) => c.visit_category === 'new_consultation').length,
    follow_ups: booked.filter((c) => c.visit_category === 'follow_up').length,
    treatment_sessions: booked.filter((c) => c.visit_category === 'treatment_session').length,
  };
};

/**
 * 021 US16 (FR-103–FR-105; MVP v1.16 §8 rule 19; research R37; contracts/endpoints.md Part F): the dashboard's
 * statistics — booked, waiting, in chair, done, no-show, new consultations and follow-ups — counted over the same
 * appointments as `GET /appointments/today` for the same day and branch, so the figures never disagree with the waiting
 * list: a doctor (own scope) counts their own patients, the front desk and the owner the branch.
 */
describe('GET /appointments/today/stats', () => {
  let ctx: CycleContext;
  const ids = {} as Record<string, string>;
  let seq = 0;

  const stats = (token: string, query = '') => request(app).get(`/api/v1/appointments/today/stats${query}`).set(bearer(token));
  const board = (token: string, query = '') => request(app).get(`/api/v1/appointments/today${query}`).set(bearer(token));
  const boardCounts = async (token: string, query = '') => countsOf((await board(token, query)).body.data.cards as Card[]);

  const newPatient = async (label: string) => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-ST-${seq}`, first_name: label, last_name: 'Patient', phone: `+96650002${String(1000 + seq)}` },
      })
    ).id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const [p3, p4, p5, p6, p7] = [await newPatient('Huda'), await newPatient('Khalid'), await newPatient('Lina'), await newPatient('Majed'), await newPatient('Nour')];

    // Sara saw the doctor five days ago (a completed new consultation): today's visit with the doctor is a follow-up.
    const fiveDaysAgo = dayFromToday(-5);
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: ctx.patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: 'ENC-ST-1',
        encounter_date: parseDate(fiveDaysAgo), start_time: new Date(`${fiveDaysAgo}T09:00:00.000Z`), end_time: new Date(`${fiveDaysAgo}T09:30:00.000Z`),
        chief_complaint: 'Pain', status: 'completed', visit_category: 'new_consultation',
      },
    });

    // The doctor's day: one of every group, and a cancelled one that no longer counts.
    ids.followUp = (await createAppointment(ctx, { status: 'scheduled', startTime: '08:00' })).id;
    ids.confirmed = (await createAppointment(ctx, { status: 'confirmed', startTime: '08:30', patientId: ctx.otherPatientId })).id;
    ids.waiting = (await createAppointment(ctx, { status: 'checked_in', startTime: '09:00', patientId: p3 })).id;
    const chair = await createAppointment(ctx, { status: 'checked_in', startTime: '09:30', patientId: p4 });
    ids.chair = chair.id;
    await startVisit(app, ctx.doctor.token, { appointment_id: chair.id });
    ids.done = (await createAppointment(ctx, { status: 'completed', startTime: '10:00', patientId: p5 })).id;
    ids.noShow = (await createAppointment(ctx, { status: 'no_show', startTime: '10:30', patientId: p6 })).id;
    ids.cancelled = (await createAppointment(ctx, { status: 'cancelled', startTime: '11:00', patientId: p3 })).id;
    // 039 (MVP v1.35 §8 rule 22): arrived and paying at the desk — counted apart from the waiting room.
    ids.awaiting = (await createAppointment(ctx, { status: 'awaiting_payment', startTime: '11:30', patientId: p7, checkInTime: new Date() })).id;

    // The other doctor: Sara is a new consultation for them; Omar is waiting.
    ids.otherScheduled = (await createAppointment(ctx, { status: 'scheduled', startTime: '08:00', providerId: ctx.otherDoctor.id })).id;
    ids.otherWaiting = (await createAppointment(ctx, { status: 'checked_in', startTime: '08:30', providerId: ctx.otherDoctor.id, patientId: ctx.otherPatientId })).id;

    // Not counted today: another day, another branch.
    await createAppointment(ctx, { status: 'scheduled', date: dayFromToday(1), patientId: p5 });
    const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } });
    ids.northBranch = north.id;
    await createAppointment(ctx, { status: 'checked_in', branchId: north.id, patientId: p6 });
  });
  afterAll(disconnectDb);

  it('counts the branch for the owner: the eight figures, matching the board', async () => {
    const res = await stats(ctx.ownerToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ booked: 9, awaiting_payment: 1, waiting: 2, in_chair: 1, done: 1, no_show: 1, new_consultations: 8, follow_ups: 1, treatment_sessions: 0 });
    expect(res.body.data).toEqual(await boardCounts(ctx.ownerToken));
  });

  it('counts only the doctor\'s own patients (own scope), whatever provider they ask for', async () => {
    const res = await stats(ctx.doctor.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ booked: 7, awaiting_payment: 1, waiting: 1, in_chair: 1, done: 1, no_show: 1, new_consultations: 6, follow_ups: 1, treatment_sessions: 0 });
    expect(res.body.data).toEqual(await boardCounts(ctx.doctor.token));
    expect((await stats(ctx.doctor.token, `?provider_id=${ctx.otherDoctor.id}`)).body.data).toEqual(res.body.data);
  });

  it('counts the branch for the receptionist, and one provider on request', async () => {
    const res = await stats(ctx.receptionist.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(await boardCounts(ctx.receptionist.token));
    expect(res.body.data.booked).toBe(9);

    const one = await stats(ctx.ownerToken, `?provider_id=${ctx.otherDoctor.id}`);
    expect(one.body.data).toEqual({ booked: 2, awaiting_payment: 0, waiting: 1, in_chair: 0, done: 0, no_show: 0, new_consultations: 2, follow_ups: 0, treatment_sessions: 0 });
    expect(one.body.data).toEqual(await boardCounts(ctx.ownerToken, `?provider_id=${ctx.otherDoctor.id}`));
  });

  it('follows the board at once after a change (nothing stale)', async () => {
    const checkIn = await request(app).post(`/api/v1/appointments/${ids.otherScheduled}/check-in`).set(bearer(ctx.ownerToken)).send({});
    expect(checkIn.status).toBe(200);
    const res = await stats(ctx.ownerToken);
    expect(res.body.data).toMatchObject({ booked: 9, awaiting_payment: 1, waiting: 3 });
    expect(res.body.data).toEqual(await boardCounts(ctx.ownerToken));
  });

  it('reads another day and another branch of the organisation; refuses a foreign branch and bad input', async () => {
    const tomorrow = await stats(ctx.ownerToken, `?date=${dayFromToday(1)}`);
    expect(tomorrow.status).toBe(200);
    expect(tomorrow.body.data).toMatchObject({ booked: 1, waiting: 0 });
    expect(tomorrow.body.data).toEqual(await boardCounts(ctx.ownerToken, `?date=${dayFromToday(1)}`));

    const north = await stats(ctx.ownerToken, `?branch_id=${ids.northBranch}`);
    expect(north.body.data).toEqual({ booked: 1, awaiting_payment: 0, waiting: 1, in_chair: 0, done: 0, no_show: 0, new_consultations: 1, follow_ups: 0, treatment_sessions: 0 });

    expect((await stats(ctx.ownerToken, '?branch_id=00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await stats(ctx.ownerToken, '?date=tomorrow')).status).toBe(400);
    expect((await stats(ctx.ownerToken, '?branch_id=nope')).status).toBe(400);
  });

  it('answers zeros for a day without appointments', async () => {
    const res = await stats(ctx.ownerToken, `?date=${dayFromToday(30)}`);
    expect(res.body.data).toEqual({ booked: 0, awaiting_payment: 0, waiting: 0, in_chair: 0, done: 0, no_show: 0, new_consultations: 0, follow_ups: 0, treatment_sessions: 0 });
  });

  it('refuses a caller without appointments:read (403)', async () => {
    expect((await stats(ctx.accountant.token)).status).toBe(403);
  });

  /** 021 US16 (FR-104): *My card* reads the signed-in provider's photo, employee number, default room and specialty. */
  describe('the login payload carries what My card shows', () => {
    const login = (email: string) => request(app).post('/api/v1/auth/login').send({ email, password: 'Password123' });

    it('names the default room (id and name) with the employee number and specialty', async () => {
      const room = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'Chair 4', code: 'C4' } });
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { employee_number: 'EMP-104', specialty: 'Endodontics', default_room_id: room.id } });
      const res = await login('doctor-cycle@test.clinic');
      expect(res.status).toBe(200);
      expect(res.body.data.user).toMatchObject({
        employee_number: 'EMP-104',
        specialty: 'Endodontics',
        default_room_id: room.id,
        default_room: { id: room.id, name: 'Chair 4' },
        avatar_url: null,
      });
    });

    it('answers null for a user without a default room', async () => {
      const res = await login('receptionist-cycle@test.clinic');
      expect(res.status).toBe(200);
      expect(res.body.data.user.default_room).toBeNull();
    });
  });
});
