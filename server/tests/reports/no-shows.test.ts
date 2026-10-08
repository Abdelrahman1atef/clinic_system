import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { fixClock, insertAppointments, newPatient, patientName, realClock } from './fixtures';

interface PatientRef {
  id: string;
  patient_number: string;
  name: string;
  name_ar: string | null;
  phone: string;
}

interface NoShows {
  generated_at: string;
  scope: string;
  filters: { from: string; to: string; branch_id: string | null; provider_id: string | null };
  items: {
    appointment: { id: string; appointment_number: string; date: string; start_time: string };
    patient: PatientRef & { no_show_count: number };
    provider: { id: string; name: string; name_ar: string | null };
    rebooked_by: { id: string; appointment_number: string; date: string; status: string } | null;
  }[];
  total: number;
  skip: number;
  take: number;
  repeat_patients: { patient: PatientRef; no_show_count: number; last_no_show_date: string }[];
}

/**
 * 025 US4 (FR-022; MVP v1.20 §15 rule 9; §21 Appointment #4): the period's no-shows, newest first and paged, each with
 * the patient's total no-shows and the appointment that rebooked it (021 rule 17, `rebooked_from`), and the patients with
 * a no-show in the period whose count is 3 or more (highest first, at most 50).
 *
 * October 2026 (today 8 October): #1 A 2 Oct 09:00 (the doctor; rebooked on 12 Oct, confirmed), #2 B 5 Oct 10:30 (the
 * other doctor), #3 C 5 Oct 09:00 (the doctor), #4 A 7 Oct 11:00 (the other doctor; rebooked on 9 Oct, scheduled), #5 E
 * 8 Oct 08:00 (the doctor), #6 F 3 Oct at North. No-show counts: A 4, B 3, C 1, D 5 (only a September no-show), E 3, F 3.
 */
describe('GET /reports/no-shows', () => {
  let ctx: CycleContext;
  let northId: string;
  const OCTOBER = 'from=2026-10-01&to=2026-10-31';
  const ids = {} as Record<string, string>;
  const people = {} as Record<string, { id: string; patient_number: string; first_name: string; last_name: string; phone: string }>;
  const get = (token: string, query: string) => request(app).get(`/api/v1/reports/no-shows?${query}`).set(bearer(token));
  const read = async (query: string, token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as NoShows;
  };
  const order = (data: NoShows) => data.items.map((item) => item.appointment.id);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-08', '10:00');
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    const D = ctx.doctor.id;
    const O = ctx.otherDoctor.id;
    const counts: [string, number][] = [['A', 4], ['B', 3], ['C', 1], ['D', 5], ['E', 3], ['F', 3]];
    for (const [key, count] of counts) {
      people[key] = await newPatient({ branchId: key === 'F' ? northId : ctx.branchId, firstName: 'Missed', lastName: key, noShowCount: count });
    }
    const at = (key: string, date: string, startTime: string, providerId: string, branchId = ctx.branchId) =>
      ({ date, startTime, status: 'no_show' as const, providerId, patientId: people[key].id, branchId });
    [ids.n1, ids.n2, ids.n3, ids.n4, ids.n5, ids.n6, ids.september] = await insertAppointments(ctx.userId, [
      at('A', '2026-10-02', '09:00', D),
      at('B', '2026-10-05', '10:30', O),
      at('C', '2026-10-05', '09:00', D),
      at('A', '2026-10-07', '11:00', O),
      at('E', '2026-10-08', '08:00', D),
      at('F', '2026-10-03', '10:00', O, northId),
      at('D', '2026-09-20', '09:00', D),
    ]);
    // The rebookings (021 rule 17), and other October appointments that are not no-shows.
    [ids.r1, ids.r2] = await insertAppointments(ctx.userId, [
      { date: '2026-10-12', startTime: '09:00', status: 'confirmed', providerId: D, patientId: people.A.id, branchId: ctx.branchId, rebookedFrom: ids.n1 },
      { date: '2026-10-09', startTime: '11:00', status: 'scheduled', providerId: O, patientId: people.A.id, branchId: ctx.branchId, rebookedFrom: ids.n4 },
    ]);
    await insertAppointments(ctx.userId, [
      { date: '2026-10-06', status: 'completed', providerId: D, patientId: people.B.id, branchId: ctx.branchId },
      { date: '2026-10-06', status: 'cancelled', providerId: O, patientId: people.B.id, branchId: ctx.branchId },
    ]);

    // June: 52 patients with three no-shows each, one of them in June — the repeat list stops at 50.
    const june = await Promise.all(Array.from({ length: 52 }, (_, i) => newPatient({ branchId: ctx.branchId, firstName: 'June', lastName: `P${i}`, noShowCount: 3 })));
    await insertAppointments(ctx.userId, june.map((p) => ({ date: '2026-06-10', status: 'no_show' as const, providerId: D, patientId: p.id, branchId: ctx.branchId })));
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('lists the period\'s no-shows newest first with the patient, the provider and the rebooking (scenario 5)', async () => {
    const data = await read(OCTOBER);
    expect(data).toMatchObject({ scope: 'all', total: 6, skip: 0, take: 20, filters: { from: '2026-10-01', to: '2026-10-31', branch_id: null, provider_id: null } });
    expect(order(data)).toEqual([ids.n5, ids.n4, ids.n2, ids.n3, ids.n6, ids.n1]);
    const first = data.items[5];
    const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: ids.n1 } });
    const rebooking = await prisma.appointment.findUniqueOrThrow({ where: { id: ids.r1 } });
    expect(first).toEqual({
      appointment: { id: ids.n1, appointment_number: appointment.appointment_number, date: '2026-10-02', start_time: '09:00' },
      patient: { id: people.A.id, patient_number: people.A.patient_number, name: patientName(people.A), name_ar: null, phone: people.A.phone, no_show_count: 4 },
      provider: { id: ctx.doctor.id, name: 'doctor User', name_ar: 'دينا الطبيبة' },
      rebooked_by: { id: ids.r1, appointment_number: rebooking.appointment_number, date: '2026-10-12', status: 'confirmed' },
    });
    expect(data.items[1].rebooked_by).toMatchObject({ id: ids.r2, date: '2026-10-09', status: 'scheduled' });
    // Not rebooked: *Rebook* is offered by the client.
    expect(data.items[0].rebooked_by).toBeNull();
    expect(data.items[0].patient).toMatchObject({ id: people.E.id, no_show_count: 3 });
  });

  it('pages the list in its order', async () => {
    const page = await read(`${OCTOBER}&skip=2&take=2`);
    expect(page).toMatchObject({ total: 6, skip: 2, take: 2 });
    expect(order(page)).toEqual([ids.n2, ids.n3]);
    expect(order(await read(`${OCTOBER}&skip=6`))).toEqual([]);
  });

  it('lists the patients with a no-show in the period and 3 or more in total, highest first (scenario 6, §21 Appointment #4)', async () => {
    const data = await read(OCTOBER);
    expect(data.repeat_patients.map((r) => [r.patient.id, r.no_show_count, r.last_no_show_date])).toEqual([
      [people.A.id, 4, '2026-10-07'],
      [people.E.id, 3, '2026-10-08'],
      [people.B.id, 3, '2026-10-05'],
      [people.F.id, 3, '2026-10-03'],
    ]);
    expect(data.repeat_patients[0].patient).toEqual({ id: people.A.id, patient_number: people.A.patient_number, name: patientName(people.A), name_ar: null, phone: people.A.phone });
  });

  it('lists at most 50 repeat patients', async () => {
    const june = await read('from=2026-06-01&to=2026-06-30');
    expect(june.total).toBe(52);
    expect(june.items).toHaveLength(20);
    expect(june.repeat_patients).toHaveLength(50);
  });

  it('narrows to a provider and to a branch', async () => {
    const doctor = await read(`${OCTOBER}&provider_id=${ctx.doctor.id}`);
    expect(doctor.filters.provider_id).toBe(ctx.doctor.id);
    expect(order(doctor)).toEqual([ids.n5, ids.n3, ids.n1]);
    expect(doctor.repeat_patients.map((r) => [r.patient.id, r.last_no_show_date])).toEqual([
      [people.A.id, '2026-10-02'],
      [people.E.id, '2026-10-08'],
    ]);
    const north = await read(`${OCTOBER}&branch_id=${northId}`);
    expect(order(north)).toEqual([ids.n6]);
    expect(north.repeat_patients.map((r) => r.patient.id)).toEqual([people.F.id]);
  });

  it('gives the doctor their own no-shows; refuses another provider, the accountant and the front desk (rule 3)', async () => {
    const own = await read(OCTOBER, ctx.doctor.token);
    expect(own.scope).toBe('summary');
    expect(order(own)).toEqual([ids.n5, ids.n3, ids.n1]);
    expect((await get(ctx.doctor.token, `${OCTOBER}&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
    expect((await get(ctx.accountant.token, OCTOBER)).status).toBe(403);
    expect((await get(ctx.receptionist.token, OCTOBER)).status).toBe(403);
    expect((await request(app).get(`/api/v1/reports/no-shows?${OCTOBER}`)).status).toBe(401);
  });

  it('answers an empty period with an empty list', async () => {
    const empty = await read('from=2027-01-01&to=2027-01-31');
    expect(empty).toMatchObject({ items: [], total: 0, repeat_patients: [] });
  });

  it('refuses a malformed page (422)', async () => {
    expect((await get(ctx.ownerToken, `${OCTOBER}&take=0`)).status).toBe(422);
    expect((await get(ctx.ownerToken, `${OCTOBER}&skip=-1`)).status).toBe(422);
  });
});
