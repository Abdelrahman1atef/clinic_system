import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

interface TimelineItem { type: string; ref: { id: string }; edited?: { at: string; by: { id: string; name: string } | null } | null }

/**
 * 046 (MVP v1.44 §9 rule 25; audit 2026-10-25 CLN-12; owner decision 2026-10-27): reopening a completed visit to correct it
 * leaves its appointment Completed (§8 — terminal), through the reopen and the second completion; the visit records the
 * latest reopen (`reopened_at`, `reopened_by`) and is shown *Edited after completion* on its page, the visit list and the
 * patient timeline.
 */
describe('encounters: a reopened visit leaves its appointment Completed (§9 rule 25)', () => {
  let ctx: CycleContext;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const appointmentOf = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });

  /** A visit of today's appointment, completed: the appointment is Completed with its check-out time. */
  const completedVisit = async () => {
    const apt = await createAppointment(ctx, { date: today(), startTime: '08:00', status: 'checked_in' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id });
    await putFresh(app, `/api/v1/encounters/${visit.id}`, ctx.doctor.token, { clinical_notes: 'Examined.' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    expect((await appointmentOf(apt.id)).status).toBe('completed');
    return { apt, visit };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('reopening moves the visit only: the appointment stays Completed with its check-out time', async () => {
    const { apt, visit } = await completedVisit();
    const checkOut = (await appointmentOf(apt.id)).check_out_time;
    const reopened = await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data.status).toBe('in_progress');
    const after = await appointmentOf(apt.id);
    expect(after.status).toBe('completed');
    expect(after.check_out_time).toEqual(checkOut);
  });

  it('records who reopened it and when, and completing it again leaves the appointment as it is', async () => {
    const { apt, visit } = await completedVisit();
    const checkOut = (await appointmentOf(apt.id)).check_out_time;
    const reopened = await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' });
    expect(reopened.body.data.reopened_at).toBeTruthy();
    expect(reopened.body.data.reopened_by).toBe(ctx.userId);

    const again = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe('completed');
    const after = await appointmentOf(apt.id);
    expect(after.status).toBe('completed');
    expect(after.check_out_time).toEqual(checkOut);

    const detail = await get(ctx.doctor.token, `encounters/${visit.id}`);
    expect(detail.body.data).toMatchObject({ reopened_by: ctx.userId, reopened_by_user: { id: ctx.userId } });
    expect(detail.body.data.reopened_at).toBeTruthy();
  });

  it('the visit list and the patient timeline mark the visit edited after completion; a visit never reopened is not', async () => {
    const plain = await completedVisit();
    const edited = await completedVisit();
    await post(ctx.ownerToken, `encounters/${edited.visit.id}/reopen`, { reason: 'Reopened for the test' });

    const list = await get(ctx.doctor.token, `encounters?patient_id=${ctx.patientId}`);
    expect(list.status).toBe(200);
    const listed = (id: string) => (list.body.data.items as { id: string; reopened_at: string | null }[]).find((e) => e.id === id);
    expect(listed(edited.visit.id)?.reopened_at).toBeTruthy();
    expect(listed(plain.visit.id)?.reopened_at).toBeNull();

    const timeline = await get(ctx.doctor.token, `patients/${ctx.patientId}/timeline`);
    expect(timeline.status).toBe(200);
    const items = timeline.body.data.items as TimelineItem[];
    const item = (id: string) => items.find((i) => i.type === 'encounter' && i.ref.id === id);
    expect(item(edited.visit.id)?.edited).toMatchObject({ by: { id: ctx.userId } });
    expect(item(edited.visit.id)?.edited?.at).toBeTruthy();
    expect(item(plain.visit.id)?.edited ?? null).toBeNull();
  });
});
