import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { parseDate } from '../../src/shared/time';

/**
 * 041 (MVP v1.40 §8 rules 24–25; spec FR-001–FR-006): every arrival takes the next ticket of its branch-day — any arrival path,
 * simultaneous arrivals included — and keeps it; the user who made the arrival is recorded.
 */
describe('waiting room: tickets and who checked in (rules 24–25)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const setFee = (fee: number) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: fee } });
  const newPatient = async (branchId = ctx.branchId) => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: branchId, patient_number: `P-TKT-${seq}`, first_name: 'Ticket', last_name: `Holder${seq}`, phone: `+9665000084${String(seq).padStart(2, '0')}` },
    });
  };
  const booked = async (o: { branchId?: string; startTime?: string } = {}) => {
    const patient = await newPatient(o.branchId);
    return createAppointment(ctx, { patientId: patient.id, status: 'scheduled', branchId: o.branchId, startTime: o.startTime });
  };
  const ticketOf = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { id } })).ticket_number;
  const newBranch = async () => {
    seq += 1;
    const branch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: `Branch ${seq}`, code: `B${seq}`, country: 'SA' } });
    // 047 (MVP v1.45 §6 rule 35): the desk checks in only where it works — it is assigned to each branch it serves here.
    await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: ctx.receptionist.id, branch_id: branch.id } });
    return branch;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);
  beforeEach(() => setFee(0));

  it('numbers the arrivals of a branch-day 1, 2, 3 in arrival order; another branch has its own 1', async () => {
    const branch = await newBranch();
    const [a, b, c] = [await booked({ branchId: branch.id }), await booked({ branchId: branch.id }), await booked({ branchId: branch.id })];
    for (const apt of [b, a, c]) expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    expect([await ticketOf(b.id), await ticketOf(a.id), await ticketOf(c.id)]).toEqual([1, 2, 3]);

    const other = await newBranch();
    const first = await booked({ branchId: other.id });
    expect((await post(ctx.receptionist.token, `appointments/${first.id}/check-in`)).status).toBe(200);
    expect(await ticketOf(first.id)).toBe(1);
  });

  it('a new day starts again at 1 (the appointment\'s own date)', async () => {
    const branch = await newBranch();
    const patient = await newPatient(branch.id);
    const today = await booked({ branchId: branch.id });
    expect((await post(ctx.receptionist.token, `appointments/${today.id}/check-in`)).status).toBe(200);
    const tomorrow = await prisma.appointment.create({
      data: {
        branch_id: branch.id, patient_id: patient.id, provider_id: ctx.doctor.id, appointment_number: `APT-TKT-T-${seq}`, date: parseDate('2099-01-02'),
        start_time: '09:00', end_time: '09:30', duration: 30, status: 'checked_in', check_in_time: new Date(), created_by: ctx.doctor.id,
      },
    });
    expect(await ticketOf(tomorrow.id)).toBe(1);
  });

  it('an arrival that still has to pay already has its ticket, and keeps it after paying', async () => {
    await setFee(150);
    const apt = await booked();
    const arrived = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
    expect(arrived.body.data.status).toBe('awaiting_payment');
    const ticket = await ticketOf(apt.id);
    expect(ticket).toEqual(expect.any(Number));
    await prisma.appointment.update({ where: { id: apt.id }, data: { status: 'checked_in' } });
    expect(await ticketOf(apt.id)).toBe(ticket);
  });

  it("a walk-in check-in and a doctor's walk-in visit (straight into the chair) take tickets too", async () => {
    const patient = await newPatient();
    const walkIn = await post(ctx.receptionist.token, 'appointments/walk-in', { patient_id: patient.id, provider_id: ctx.doctor.id });
    expect(walkIn.status).toBe(201);
    expect(await ticketOf(walkIn.body.data.id)).toEqual(expect.any(Number));

    const visitor = await newPatient();
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: visitor.id, chief_complaint: 'Pain' });
    expect(await ticketOf(visit.appointment_id as string)).toEqual(expect.any(Number));
  });

  it('keeps the ticket when the arrival is undone and done again; never gives it to anyone else', async () => {
    const apt = await booked();
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    const ticket = await ticketOf(apt.id);
    await prisma.appointment.update({ where: { id: apt.id }, data: { status: 'scheduled', check_in_time: null } });
    const next = await booked();
    expect((await post(ctx.receptionist.token, `appointments/${next.id}/check-in`)).status).toBe(200);
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    expect(await ticketOf(apt.id)).toBe(ticket);
    expect(await ticketOf(next.id)).not.toBe(ticket);
  });

  it('twenty simultaneous arrivals of one branch-day hold twenty distinct consecutive tickets', async () => {
    const branch = await newBranch();
    const appointments = [];
    for (let i = 0; i < 20; i += 1) appointments.push(await booked({ branchId: branch.id }));
    const answers = await Promise.all(appointments.map((a) => post(ctx.receptionist.token, `appointments/${a.id}/check-in`)));
    // The statuses and messages are the assertion, so a refusal (e.g. a 500 from an exhausted connection pool) shows what it was.
    expect(answers.map((r) => ({ status: r.status, message: r.status === 200 ? undefined : r.body?.message }))).toEqual(Array.from({ length: 20 }, () => ({ status: 200, message: undefined })));
    const tickets = (await Promise.all(appointments.map((a) => ticketOf(a.id)))).sort((x, y) => (x ?? 0) - (y ?? 0));
    expect(tickets).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('an appointment that has not arrived has no ticket and no check-in user', async () => {
    const apt = await booked();
    const row = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
    expect(row.ticket_number).toBeNull();
    expect(row.checked_in_by).toBeNull();
  });

  it('records who made the arrival: the desk, the walk-in, the doctor of a walk-in visit; later actions keep it', async () => {
    const desk = await booked();
    expect((await post(ctx.receptionist.token, `appointments/${desk.id}/check-in`)).status).toBe(200);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: desk.id } })).checked_in_by).toBe(ctx.receptionist.id);

    const patient = await newPatient();
    const walkIn = await post(ctx.receptionist.token, 'appointments/walk-in', { patient_id: patient.id, provider_id: ctx.doctor.id });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: walkIn.body.data.id } })).checked_in_by).toBe(ctx.receptionist.id);

    const visitor = await newPatient();
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: visitor.id, chief_complaint: 'Pain' });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: visit.appointment_id as string } })).checked_in_by).toBe(ctx.doctor.id);

    // The doctor starting the desk's patient later changes nothing.
    await startVisit(app, ctx.doctor.token, { appointment_id: desk.id, chief_complaint: 'Pain' });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: desk.id } })).checked_in_by).toBe(ctx.receptionist.id);
  });
});
