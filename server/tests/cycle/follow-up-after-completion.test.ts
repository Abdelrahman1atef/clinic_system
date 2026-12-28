import request from 'supertest';
import { currentVersionOrNull, putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { cancelVisit, createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from './fixtures';

/**
 * 021 US4 (FR-029; MVP v1.16 §9 rule 20, research R11): `PUT /encounters/:id/follow-up` keeps the follow-up editable
 * on an in-progress and a completed visit (Encounters Update with its scope), reopens nothing else, refuses a
 * cancelled visit, and is audited as an update of the encounter.
 */
describe('PUT /encounters/:id/follow-up — follow-up after completion', () => {
  let ctx: CycleContext;
  let assistantToken: string;
  let slot = 0;
  const nextStart = () => `${String(8 + Math.floor(slot / 2)).padStart(2, '0')}:${slot++ % 2 === 0 ? '00' : '30'}`;
  // 079: the follow-up save names the version the fixture doctor read (the visit is read at its own path). A visit that read cannot return -
  // a bad id, another tenant - is left without one, so the case is refused for its own reason and not by this helper.
  const followUp = async (id: string, body: Record<string, unknown>, token = ctx.doctor.token) => {
    const version = await currentVersionOrNull(app, ctx.doctor.token, `/api/v1/encounters/${id}`);
    return request(app).put(`/api/v1/encounters/${id}/follow-up`).set(bearer(token)).send({ ...body, ...(version ? { expected_updated_at: version } : {}) });
  };

  /** A visit of the fixture doctor, started from a checked-in appointment and given a complaint. */
  const openVisit = async () => {
    const appointment = await createAppointment(ctx, { status: 'checked_in', startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointment.id });
    await putFresh(app, `/api/v1/encounters/${visit.id}`, ctx.doctor.token, { chief_complaint: 'Pain lower left', clinical_notes: 'Deep caries 19' });
    return visit;
  };

  const completedVisit = async () => {
    const visit = await openVisit();
    const done = await request(app).post(`/api/v1/encounters/${visit.id}/complete`).set(bearer(ctx.doctor.token)).send();
    expect(done.status).toBe(200);
    return visit;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
  });
  afterAll(disconnectDb);

  it('sets the follow-up on an in-progress visit of the doctor', async () => {
    const visit = await openVisit();
    const res = await followUp(visit.id, { follow_up_needed: true, follow_up_date: dayFromToday(14), follow_up_notes: 'Check the filling' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: visit.id, status: 'in_progress', follow_up_needed: true, follow_up_notes: 'Check the filling' });
    expect(String(res.body.data.follow_up_date).slice(0, 10)).toBe(dayFromToday(14));
  });

  it('changes the follow-up of a completed visit and nothing else', async () => {
    const visit = await completedVisit();
    const before = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });

    const res = await followUp(visit.id, { follow_up_needed: true, follow_up_date: dayFromToday(30), follow_up_notes: 'Review in a month' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'completed', follow_up_needed: true, follow_up_notes: 'Review in a month' });

    const after = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });
    expect(after.follow_up_needed).toBe(true);
    expect(after.follow_up_date?.toISOString().slice(0, 10)).toBe(dayFromToday(30));
    expect(after.follow_up_notes).toBe('Review in a month');
    // Nothing else is reopened or changed (§9 rule 20).
    expect(after.status).toBe('completed');
    expect(after.end_time?.getTime()).toBe(before.end_time?.getTime());
    expect(after.chief_complaint).toBe(before.chief_complaint);
    expect(after.clinical_notes).toBe(before.clinical_notes);
    expect(after.provider_id).toBe(before.provider_id);
    expect(after.cancel_reason).toBe(before.cancel_reason);
  });

  it('accepts one field at a time and clears the follow-up', async () => {
    const visit = await completedVisit();
    expect((await followUp(visit.id, { follow_up_notes: 'Bring the X-ray' })).body.data).toMatchObject({ follow_up_notes: 'Bring the X-ray', follow_up_needed: false });
    const cleared = await followUp(visit.id, { follow_up_needed: false, follow_up_date: null, follow_up_notes: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toMatchObject({ follow_up_needed: false, follow_up_date: null, follow_up_notes: null });
  });

  it('ignores every other field in the body', async () => {
    const visit = await completedVisit();
    const res = await followUp(visit.id, {
      follow_up_needed: true, follow_up_date: dayFromToday(7), chief_complaint: 'Changed', clinical_notes: 'Changed', status: 'in_progress', provider_id: ctx.otherDoctor.id,
    });
    expect(res.status).toBe(200);
    const row = await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } });
    expect(row).toMatchObject({ status: 'completed', chief_complaint: 'Pain lower left', clinical_notes: 'Deep caries 19', provider_id: ctx.doctor.id, follow_up_needed: true });
  });

  it('keeps the other edits closed on a completed visit (PUT /encounters/:id still 409)', async () => {
    const visit = await completedVisit();
    const res = await putFresh(app, `/api/v1/encounters/${visit.id}`, ctx.doctor.token, { follow_up_notes: 'Through the old route' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.encounter_not_editable'));
  });

  it('refuses a cancelled visit with 409 encounter.cancelled (en and ar)', async () => {
    const visit = await openVisit();
    expect((await cancelVisit(app, ctx.doctor.token, visit.id)).status).toBe(200);

    const res = await followUp(visit.id, { follow_up_needed: true, follow_up_date: dayFromToday(10) });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('encounter.cancelled'));
    const arabic = await request(app).put(`/api/v1/encounters/${visit.id}/follow-up`).set(bearer(ctx.doctor.token)).set('Accept-Language', 'ar').send({ follow_up_notes: 'x' });
    expect(arabic.status).toBe(409);
    expect(arabic.body.message).toBe(msg('encounter.cancelled', 'ar'));
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).follow_up_needed).toBe(false);
  });

  it('validates the body: at least one field, a date, a future date when needed', async () => {
    const visit = await completedVisit();
    expect((await followUp(visit.id, {})).status).toBe(400);
    expect((await followUp(visit.id, { follow_up_date: '14/10/2026' })).status).toBe(400);
    expect((await followUp(visit.id, { follow_up_needed: 'maybe' })).status).toBe(400);
    expect((await followUp(visit.id, { follow_up_needed: true, follow_up_date: dayFromToday(-3) })).status).toBe(400);
    expect((await followUp(visit.id, { follow_up_notes: 'x'.repeat(2001) })).status).toBe(400);
    expect((await followUp('not-a-uuid', { follow_up_notes: 'x' })).status).toBe(400);
  });

  it('follows the Encounters Update scope: own for doctors (404 on another doctor\'s visit), 403 without the grant', async () => {
    const visit = await completedVisit();
    expect((await followUp(visit.id, { follow_up_notes: 'Other doctor' }, ctx.otherDoctor.token)).status).toBe(404);
    expect((await followUp(visit.id, { follow_up_notes: 'Desk' }, ctx.receptionist.token)).status).toBe(403);
    expect((await followUp(visit.id, { follow_up_notes: 'Accounts' }, ctx.accountant.token)).status).toBe(403);
    expect((await followUp(visit.id, { follow_up_notes: 'Assistant' }, assistantToken)).status).toBe(403);
    // Full scope (the owner) reaches every visit.
    const owner = await followUp(visit.id, { follow_up_notes: 'Owner note' }, ctx.ownerToken);
    expect(owner.status).toBe(200);
    expect(owner.body.data.follow_up_notes).toBe('Owner note');
    expect((await request(app).put(`/api/v1/encounters/${visit.id}/follow-up`).send({ follow_up_notes: 'x' })).status).toBe(401);
  });

  it('is audited as an update of the encounter with the follow-up before and after', async () => {
    const visit = await completedVisit();
    const res = await followUp(visit.id, { follow_up_needed: true, follow_up_date: dayFromToday(21), follow_up_notes: 'Audited follow-up' });
    expect(res.status).toBe(200);
    // The visit's earlier updates (complaint, completion) are audited too — wait for this change's entry.
    const entry = await waitForAudit({
      action: 'update', entity_type: 'encounter', entity_id: visit.id, user_id: ctx.doctor.id,
      changes: { path: ['follow_up_notes', 'after'], equals: 'Audited follow-up' },
    });
    expect(entry.changes).toMatchObject({
      follow_up_needed: { before: false, after: true },
      follow_up_notes: { before: null, after: 'Audited follow-up' },
    });
    expect(entry.changes).not.toHaveProperty('status');
  });
});
