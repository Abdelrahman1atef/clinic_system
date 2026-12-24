import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 041 (MVP v1.40 §8 rules 25–27; spec FR-006, FR-009–FR-012, contracts/endpoints.md): the board's ticket, check-in user and call
 * fields with the branch's call mode, and *Call patient* — a mark on a waiting patient that never moves them.
 */
describe('waiting room: the board and Call patient (rules 25–27)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const today = (token: string) => request(app).get('/api/v1/appointments/today').set(bearer(token));
  const call = (token: string, id: string) => post(token, `appointments/${id}/call`);
  const arrived = async (o: { providerId?: string; status?: 'checked_in' | 'scheduled' | 'awaiting_payment' | 'completed' } = {}) => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-CALL-${seq}`, first_name: 'Called', last_name: `Patient${seq}`, phone: `+9665000085${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'scheduled', providerId: o.providerId });
    if (o.status === 'scheduled') return apt;
    expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
    if (o.status && o.status !== 'checked_in') await prisma.appointment.update({ where: { id: apt.id }, data: { status: o.status } });
    return apt;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
    await prisma.user.update({ where: { id: ctx.receptionist.id }, data: { employee_number: 'R-07' } });
  });
  afterAll(disconnectDb);

  it('the board carries the ticket, who checked in (with employee number), the call fields and the branch\'s call mode', async () => {
    const apt = await arrived();
    const board = await today(ctx.receptionist.token);
    expect(board.status).toBe(200);
    expect(board.body.data.call_mode).toBe('table');
    const card = (board.body.data.cards as { appointment: { id: string } }[]).find((c) => c.appointment.id === apt.id) as Record<string, any>;
    expect(card.appointment).toMatchObject({ ticket_number: expect.any(Number), called_at: null, call_count: 0 });
    expect(card.checked_in_by).toMatchObject({ id: ctx.receptionist.id, employee_number: 'R-07' });

    await prisma.branch.update({ where: { id: ctx.branchId }, data: { call_mode: 'sound' } });
    expect((await today(ctx.receptionist.token)).body.data.call_mode).toBe('sound');
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { call_mode: 'table' } });
  });

  it('sends an audible check-in notice to the assigned doctor and leaves the actor and unrelated doctor out', async () => {
    const apt = await arrived();
    const list = (token: string) => request(app).get('/api/v1/notifications').set(bearer(token));
    const [doctor, desk, unrelated] = await Promise.all([list(ctx.doctor.token), list(ctx.receptionist.token), list(ctx.otherDoctor.token)]);
    const matches = (response: { body: { data: { items: Array<{ action_url: string; title: string }> } } }) =>
      response.body.data.items.filter((item) => item.action_url?.includes(apt.id) && item.title === 'Patient checked in');
    expect(matches(doctor)).toEqual([expect.objectContaining({ audible: true, type: 'appointment' })]);
    expect(matches(desk)).toEqual([]);
    expect(matches(unrelated)).toEqual([]);

    const opened = await post(ctx.doctor.token, 'encounters', { appointment_id: apt.id, chief_complaint: 'Checkup' });
    expect(opened.status).toBe(201);
    const receptionistNotes = await list(ctx.receptionist.token);
    // #537 (owner 2026-12-23): opening a visit still reaches the desk's bell and still refreshes its boards, but it no longer
    // chimes — the person who opened the visit hears the notification too. The check-in arrival asserted above keeps its chime,
    // so what changed is this one key, not appointment notices.
    const visitOpened = (receptionistNotes.body.data.items as { action_url: string | null; title: string }[]).filter(
      (item) => item.action_url?.includes(apt.id) && item.title === 'Visit opened',
    );
    expect(visitOpened).toHaveLength(1);
    expect(visitOpened[0]).toMatchObject({ type: 'appointment', is_read: false, action_url: expect.stringContaining(apt.id) });
    expect(visitOpened[0]).not.toHaveProperty('audible');
  });


  it('names the employee who opened the visit separately from the person who checked in the patient', async () => {
    const apt = await arrived();
    const started = await post(ctx.doctor.token, 'encounters', { patient_id: apt.patient_id, appointment_id: apt.id });
    expect(started.status).toBe(201);
    const board = await today(ctx.receptionist.token);
    expect(board.status).toBe(200);
    const card = (board.body.data.cards as { appointment: { id: string } }[]).find((candidate) => candidate.appointment.id === apt.id);
    expect(card).toMatchObject({
      encounter: { id: started.body.data.id },
      checked_in_by: { id: ctx.receptionist.id },
      opened_by: { id: ctx.doctor.id },
      timezone: expect.any(String),
    });
  });
  it('Call marks a waiting patient — time, caller, count — and calling again counts; the patient stays Waiting; audited', async () => {
    const apt = await arrived();
    const first = await call(ctx.doctor.token, apt.id);
    expect(first.status).toBe(200);
    expect(first.body.message).toBe(msg('messages.patient_called'));
    expect(first.body.data).toMatchObject({ status: 'checked_in', call_count: 1, called_by: ctx.doctor.id, called_at: expect.any(String) });
    const second = await call(ctx.receptionist.token, apt.id);
    expect(second.body.data).toMatchObject({ status: 'checked_in', call_count: 2, called_by: ctx.receptionist.id });

    // The FIRST call's entry by what it says (after = 1): waitForAudit answers the newest match, so once the second call's entry is written too (the audit queue
    // is asynchronous) a plain "has a call_count change" lookup returned before 1 / after 2 and the test passed or failed by timing.
    const entry = await waitForAudit({ entity_type: 'appointment', entity_id: apt.id, action: 'update', changes: { path: ['call_count', 'after'], equals: 1 } });
    expect(entry.changes).toMatchObject({ call_count: { before: 0, after: 1 } });
  });

  it('recalls a patient after the visit starts and a second patient starts their own visit', async () => {
    const first = await arrived();
    expect((await call(ctx.doctor.token, first.id)).status).toBe(200);
    const second = await arrived();
    for (const appointment of [first, second]) {
      const opened = await post(ctx.doctor.token, 'encounters', { patient_id: appointment.patient_id, appointment_id: appointment.id });
      expect(opened.status).toBe(201);
    }
    const recall = await call(ctx.doctor.token, first.id);
    expect(recall.status).toBe(200);
    expect(recall.body.data).toMatchObject({ status: 'in_progress', call_count: 2, called_by: ctx.doctor.id });
    const board = await today(ctx.doctor.token);
    expect(board.body.data.cards).toEqual(expect.arrayContaining([first, second].map(({ id }) =>
      expect.objectContaining({ appointment: expect.objectContaining({ id, status: 'in_progress' }), encounter: expect.objectContaining({ status: 'in_progress' }) }),
    )));
  });

  it('refuses a call for an earlier clinic day', async () => {
    const apt = await createAppointment(ctx, { date: '2020-01-01', status: 'checked_in' });
    const board = await request(app).get('/api/v1/appointments/today?date=2020-01-01').set(bearer(ctx.doctor.token));
    const currentBoard = await today(ctx.doctor.token);
    expect(board.body.data).toMatchObject({ date: '2020-01-01', today: currentBoard.body.data.date });
    const response = await call(ctx.doctor.token, apt.id);
    expect(response.status).toBe(409);
    expect(response.body.message).toBe(msg('appointment.call_other_day'));
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).call_count).toBe(0);
  });

  it('refuses a call in any other status (409) and writes nothing', async () => {
    for (const status of ['scheduled', 'awaiting_payment', 'completed'] as const) {
      const apt = await arrived({ status });
      const res = await call(ctx.receptionist.token, apt.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('appointment.not_callable'));
      const row = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
      expect(row.call_count).toBe(0);
      expect(row.called_at).toBeNull();
    }
  });

  it('a doctor calls their own patients only (another doctor\'s is not found); a role without Appointments Update is refused', async () => {
    const others = await arrived({ providerId: ctx.otherDoctor.id });
    expect((await call(ctx.doctor.token, others.id)).status).toBe(404);
    expect((await call(ctx.accountant.token, others.id)).status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: others.id } })).call_count).toBe(0);
  });
});
