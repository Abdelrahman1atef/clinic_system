import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Audit C4-14 (MVP §9 rule 9, §21 Encounter 2; spec 009 #9): a procedure's status cannot be changed on a completed or cancelled visit
 * without reopening it - a status-only edit was let through, which fired the chart and plan hooks. 409 `errors.encounter_not_editable`.
 */
describe('procedure status on a closed visit (C4-14)', () => {
  let ctx: CycleContext;
  let slot = 0;
  const nextStart = () => `${String(8 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const put = (token: string, url: string, body: Record<string, unknown>) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  const visitWithProcedure = async () => {
    const apt = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const made = await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' });
    expect(made.status).toBe(201);
    return { visitId: visit.id, procedureId: made.body.data.id as string };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 0, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('an open visit still takes a status-only change', async () => {
    const v = await visitWithProcedure();
    const res = await put(ctx.doctor.token, `procedures/${v.procedureId}`, { status: 'completed' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('completed');
  });

  it('a completed visit refuses a status-only change (409) and the procedure stays as it was', async () => {
    const v = await visitWithProcedure();
    expect((await post(ctx.doctor.token, `encounters/${v.visitId}/complete`)).status).toBe(200);
    const res = await put(ctx.doctor.token, `procedures/${v.procedureId}`, { status: 'cancelled' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.encounter_not_editable'));
    expect((await prisma.procedure.findUniqueOrThrow({ where: { id: v.procedureId } })).status).not.toBe('cancelled');
  });

  it('a cancelled visit refuses it too', async () => {
    const v = await visitWithProcedure();
    expect((await post(ctx.doctor.token, `encounters/${v.visitId}/cancel`, { reason: 'Patient left' })).status).toBe(200);
    const res = await put(ctx.doctor.token, `procedures/${v.procedureId}`, { status: 'completed' });
    expect(res.status).toBe(409);
  });

  it('after the owner reopens the visit the change goes through', async () => {
    const v = await visitWithProcedure();
    expect((await post(ctx.doctor.token, `encounters/${v.visitId}/complete`)).status).toBe(200);
    expect((await post(ctx.ownerToken, `encounters/${v.visitId}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    expect((await put(ctx.doctor.token, `procedures/${v.procedureId}`, { status: 'cancelled' })).status).toBe(200);
  });
});
