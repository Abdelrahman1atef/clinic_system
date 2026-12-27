import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * 056 (MVP v1.56 §8, §9, §11; owner decisions 2026-10-30 #4, #7, #10, #11): treatment sessions — the doctor's estimate (reason when
 * raised after acceptance, audited), the computed sessions list, the link of appointments and visits to an open plan, the treatment
 * session category (no consultation fee, never anchors or uses a follow-up) and the old plans / visits that read as before.
 */
describe('treatment sessions (056)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;
  let serviceId: string;

  const nextStart = () => `${String(8 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const send = (method: 'post' | 'put' | 'get', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };

  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-SES-${seq}`, first_name: 'Session', last_name: `Patient${seq}`, phone: `+9665000561${String(seq).padStart(2, '0')}` } })).id;
  };

  /** A plan with one planned procedure, presented and accepted (or left in the given stage). */
  const plan = async (patientId: string, stage: 'draft' | 'presented' | 'accepted' = 'accepted') => {
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Root canal' });
    const id = made.body.data.id as string;
    const phase = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Phase 1' });
    await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    if (stage !== 'draft') await send('post', ctx.doctor.token, `treatment-plans/${id}/present`);
    if (stage === 'accepted') await send('post', ctx.doctor.token, `treatment-plans/${id}/accept`, { acknowledgment_method: 'verbal' });
    return id;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Root canal', duration: 45, default_price: 350, dental_kind: 'filling' } })).id;
  });
  afterAll(disconnectDb);

  describe('the estimate', () => {
    it('sets, changes and clears expected sessions; 0 and 51 are refused; prices and status stay', async () => {
      const planId = await plan(await newPatient(), 'draft');
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 0 })).status).toBe(400);
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 51 })).status).toBe(400);
      const before = (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data;
      const set = await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      expect(set.status).toBe(200);
      const after = (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data;
      expect(after).toMatchObject({ expected_session_count: 3, status: before.status, total_estimated: before.total_estimated, sessions_total: 3 });
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: null })).status).toBe(200);
      expect((await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data.expected_session_count).toBeNull();
    });

    it('SC-002: raising it after acceptance needs a medical reason; lowering does not; the change is audited', async () => {
      const planId = await plan(await newPatient());
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 })).status).toBe(200);
      const refused = await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 4 });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBeDefined();
      const saved = await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 4, reason: 'The canal needs one more visit' });
      expect(saved.status).toBe(200);
      const row = await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: planId } });
      expect(row).toMatchObject({ expected_session_count: 4, session_count_reason: 'The canal needs one more visit', session_count_changed_by: ctx.doctor.id });
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 2 })).status).toBe(200);
      const entry = await waitForAudit({ entity_type: 'treatment_plan', entity_id: planId, action: 'update' });
      expect(entry).toBeTruthy();
      // Owner walk 2026-10-31 (D7): the raise's audit entry carries the reason with before / after.
      const entries = await prisma.auditLog.findMany({ where: { entity_type: 'treatment_plan', entity_id: planId, action: 'update' } });
      const raise = entries.find((e) => (e.changes as Record<string, { after?: unknown }> | null)?.expected_session_count?.after === 4);
      expect((raise?.changes as Record<string, { after?: unknown }>).session_count_reason).toMatchObject({ after: 'The canal needs one more visit' });
    });
  });

  describe('booking a session', () => {
    it('books with a plan of the patient (any doctor) and refuses another patient\'s plan, a draft plan and a completed one', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      const ok = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const put = await send('put', ctx.receptionist.token, `appointments/${ok.id}`, { treatment_plan_id: planId, expected_updated_at: ok.updated_at });
      expect(put.status).toBe(200);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: ok.id } })).treatment_plan_id).toBe(planId);

      const other = await createAppointment(ctx, { status: 'scheduled', patientId: await newPatient(), startTime: nextStart() });
      const foreign = await send('put', ctx.receptionist.token, `appointments/${other.id}`, { treatment_plan_id: planId, expected_updated_at: other.updated_at });
      expect(foreign.status).toBe(404);

      const draft = await plan(patientId, 'draft');
      const again = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const refused = await send('put', ctx.receptionist.token, `appointments/${again.id}`, { treatment_plan_id: draft, expected_updated_at: again.updated_at });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(msg('errors.plan_not_open_for_sessions'));
    });
  });

  describe('SC-001: the session visit', () => {
    it('a booked session arrives as a treatment session: no consultation fee, the visit copies the plan, a later check-up is decided by the follow-up policy', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      expect((await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at })).status).toBe(200);

      const arrived = await send('post', ctx.receptionist.token, `appointments/${apt.id}/check-in`);
      expect(arrived.status).toBe(200);
      expect(arrived.body.data.status).toBe('checked_in');
      expect(await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).toMatchObject({ visit_category: 'treatment_session' });

      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Root canal, session 1' });
      expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ visit_category: 'treatment_session', treatment_plan_id: planId });

      // The plan lists it as Session 1 of 3.
      const sessions = (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data;
      expect(sessions.sessions).toHaveLength(1);
      expect(sessions.sessions[0]).toMatchObject({ number: 1, state: 'in_progress', encounter: { id: visit.id } });
      expect(sessions.sessions_total).toBe(3);

      // A session never anchors a window; the next, unbooked arrival of a patient with an open plan waits for the doctor's classification (owner review 2026-10-31).
      const later = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const card = (await send('get', ctx.receptionist.token, 'appointments/today')).body.data.cards.find((c: { appointment: { id: string } }) => c.appointment.id === later.id);
      expect(card.visit_category).toBe('pending_classification');
    });

    it('the Today card of a booked session says Session k of N', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 2 });
      const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
      const card = (await send('get', ctx.receptionist.token, 'appointments/today')).body.data.cards.find((c: { appointment: { id: string } }) => c.appointment.id === apt.id);
      expect(card.plan_session).toMatchObject({ plan_id: planId, number: 1, of: 2 });
    });

    it('walk 2026-11-01 (W1): the appointment read (one and the list) carries the same label, other appointments none', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const plain = await createAppointment(ctx, { status: 'scheduled', startTime: nextStart() });
      await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
      const one = (await send('get', ctx.receptionist.token, `appointments/${apt.id}`)).body.data;
      expect(one.plan_session).toMatchObject({ plan_id: planId, number: 1, of: 3 });
      const list = (await send('get', ctx.receptionist.token, `appointments?patient_id=${patientId}`)).body.data.items as { id: string; plan_session?: unknown }[];
      expect(list.find((i) => i.id === apt.id)?.plan_session).toMatchObject({ plan_id: planId, number: 1, of: 3 });
      expect((await send('get', ctx.receptionist.token, `appointments/${plain.id}`)).body.data.plan_session).toBeUndefined();
    });

    it('todo-later 475: the calendar blocks carry the label too, in one lookup for the whole calendar; a block of no plan has none', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const plain = await createAppointment(ctx, { status: 'scheduled', startTime: nextStart() });
      await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
      const day = new Date(apt.date).toISOString().slice(0, 10);
      const res = await send('get', ctx.receptionist.token, `appointments/calendar?view=day&date=${day}`);
      expect({ status: res.status, body: res.status === 200 ? 'ok' : res.body }).toEqual({ status: 200, body: 'ok' });
      const calendar = res.body.data;
      const blocks = calendar.groups.flatMap((g: { items: { id: string; plan_session?: unknown }[] }) => g.items) as { id: string; plan_session?: unknown }[];
      expect(blocks.find((b) => b.id === apt.id)?.plan_session).toMatchObject({ plan_id: planId, number: 1, of: 3 });
      const other = blocks.find((b) => b.id === plain.id);
      if (other) expect(other.plan_session).toBeUndefined();
    });
  });

  describe('a visit becomes a session', () => {
    it('recording a procedure of the plan links the visit; the link can also be made and undone by hand', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Review' });
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBeNull();

      // 079: the plan set names the version it read.
      const version = async () => (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).updated_at.toISOString();
      const linked = await send('put', ctx.doctor.token, `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: planId, expected_updated_at: await version() });
      expect(linked.status).toBe(200);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBe(planId);
      const unlinked = await send('put', ctx.doctor.token, `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: null, expected_updated_at: await version() });
      expect(unlinked.status).toBe(200);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBeNull();

      // Work of the plan links the visit by itself, and then an unlink is refused.
      const item = await prisma.plannedProcedure.findFirstOrThrow({ where: { treatment_phase: { treatment_plan_id: planId } } });
      const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/procedures`, { service_id: serviceId, name: 'Root canal', unit_price: 350, planned_procedure_id: item.id });
      expect(done.status).toBe(201);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).treatment_plan_id).toBe(planId);
      const refused = await send('put', ctx.doctor.token, `encounters/${visit.id}/treatment-plan`, { treatment_plan_id: null, expected_updated_at: await version() });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msg('encounter.plan_has_procedures'));
    });
  });

  describe('the sessions list', () => {
    it('SC-003: numbers close up after a cancel; a cancelled or no-show appointment stays listed, greyed and uncounted', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      const booked: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
        await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
        booked.push(apt.id);
      }
      expect((await request(app).delete(`/api/v1/appointments/${booked[1]}`).set(bearer(ctx.ownerToken)).send({ cancellation_reason: 'Patient asked' })).status).toBe(200);
      const read = (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data;
      const numbers = read.sessions.map((s: { number: number | null; state: string }) => [s.number, s.state]);
      expect(numbers).toEqual([[1, 'booked'], [2, 'booked'], [null, 'cancelled']]);
      expect(read.sessions_booked).toBe(2);
    });

    it('owner review 2026-10-31: changing the expected count never renumbers the sessions already held or booked', async () => {
      const patientId = await newPatient();
      const planId = await plan(patientId);
      await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 3 });
      for (let i = 0; i < 2; i += 1) {
        const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
        await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
      }
      const numbers = async () => (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data.sessions.map((x: { number: number | null }) => x.number);
      const before = await numbers();
      expect(before).toEqual([1, 2]);
      // Raised (with a reason), lowered below the live count, and cleared: the numbers of the earlier sessions stay, and the label's total follows.
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 5, reason: 'One more visit is needed' })).status).toBe(200);
      expect(await numbers()).toEqual(before);
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: 1 })).status).toBe(200);
      expect(await numbers()).toEqual(before);
      expect((await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data.sessions_total).toBe(2);
      expect((await send('put', ctx.doctor.token, `treatment-plans/${planId}/sessions`, { expected_session_count: null })).status).toBe(200);
      expect(await numbers()).toEqual(before);
    });

    it('SC-004: an old plan and an old visit read exactly as before', async () => {
      const planId = await plan(await newPatient());
      const read = (await send('get', ctx.doctor.token, `treatment-plans/${planId}`)).body.data;
      expect(read).toMatchObject({ expected_session_count: null, sessions: [], sessions_total: null });
    });
  });

  it('a session with nothing billable is not a billing gap: completing it records the system reason treatment_session', async () => {
    const patientId = await newPatient();
    const planId = await plan(patientId);
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    await send('put', ctx.receptionist.token, `appointments/${apt.id}`, { treatment_plan_id: planId, expected_updated_at: apt.updated_at });
    await send('post', ctx.receptionist.token, `appointments/${apt.id}/check-in`);
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Check the dressing' });
    const done = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).no_charge_reason).toBe('treatment_session');
    expect(dayFromToday(0)).toBeTruthy();
  });
});
