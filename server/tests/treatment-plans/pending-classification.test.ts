import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { parseDate } from '../../src/shared/time';

/**
 * 056 (owner review 2026-10-31): a patient with an Accepted / In-progress plan who arrives with a visit the desk did not link to it
 * is *pending classification* - no consultation fee, no automatic exemption, no consultation invoice, no follow-up anchored or used -
 * until the doctor classifies the visit as a session of the plan or as a consultation (the 054 rules then decide, dated by the arrival
 * day). The visit cannot be completed while it is pending. Any other arrival follows 054 unchanged.
 */
describe('pending classification (056, owner review 2026-10-31)', () => {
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
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PEN-${seq}`, first_name: 'Pending', last_name: `Patient${seq}`, phone: `+9665000562${String(seq).padStart(2, '0')}` } })).id;
  };

  const plan = async (patientId: string, stage: 'draft' | 'accepted' = 'accepted') => {
    const made = await send('post', ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Root canal' });
    const id = made.body.data.id as string;
    const phase = await send('post', ctx.doctor.token, `treatment-plans/${id}/phases`, { name: 'Phase 1' });
    await send('post', ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
    if (stage === 'accepted') {
      await send('post', ctx.doctor.token, `treatment-plans/${id}/present`);
      await send('post', ctx.doctor.token, `treatment-plans/${id}/accept`, { acknowledgment_method: 'verbal' });
    }
    return id;
  };

  /** An earlier completed arrival of the doctor with the category fixed at it (no visit - the doctor never opened it). */
  const earlierArrival = async (patientId: string, daysAgo: number, category: 'new_consultation' | 'follow_up') => {
    seq += 1;
    const day = dayFromToday(-daysAgo);
    return prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, appointment_number: `APT-PEN-${seq}`,
        date: parseDate(day), start_time: '09:00', end_time: '09:30', duration: 30, status: 'completed', visit_category: category, check_in_time: new Date(`${day}T06:00:00.000Z`),
      },
    });
  };

  /** A patient with an open plan whose unlinked appointment has arrived (checked in) and whose visit the doctor started. */
  const pendingVisit = async (patientId?: string) => {
    const pid = patientId ?? (await newPatient());
    const planId = await plan(pid);
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId: pid, startTime: nextStart() });
    const arrived = await send('post', ctx.receptionist.token, `appointments/${apt.id}/check-in`);
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Follow the work' });
    return { pid, planId, apt, arrived, visit };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: null } });
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Root canal', duration: 45, default_price: 350, dental_kind: 'filling' } })).id;
  });
  afterAll(disconnectDb);

  it('the arrival of a patient with an open plan and an unlinked appointment: pending, no fee asked, nothing anchored', async () => {
    const { apt, arrived, visit } = await pendingVisit();
    expect(arrived.status).toBe(200);
    // The 039 gate asks nothing: straight to the waiting room (a new consultation would wait for 200 at the desk).
    expect(arrived.body.data.status).toBe('checked_in');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).visit_category).toBe('pending_classification');
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).visit_category).toBe('pending_classification');
    expect(await prisma.followUpEntitlement.count({ where: { anchor_appointment_id: apt.id } })).toBe(0);
    expect(await prisma.followUpRedemption.count({ where: { appointment_id: apt.id } })).toBe(0);
    expect(await prisma.invoice.count({ where: { appointment_id: apt.id } })).toBe(0);
    const card = (await send('get', ctx.receptionist.token, 'appointments/today')).body.data.cards.find((c: { appointment: { id: string } }) => c.appointment.id === apt.id);
    expect(card.visit_category).toBe('pending_classification');
  });

  it('the visit cannot be completed while it is pending', async () => {
    const { visit } = await pendingVisit();
    const refused = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('encounter.classification_pending'));
  });

  it('pending -> a session of the plan: no fee, the plan is linked on the visit and the appointment, the visit can complete', async () => {
    const { pid, planId, apt, visit } = await pendingVisit();
    const done = await send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'treatment_session', treatment_plan_id: planId });
    expect(done.status).toBe(200);
    expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ visit_category: 'treatment_session', treatment_plan_id: planId });
    expect(await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).toMatchObject({ visit_category: 'treatment_session', treatment_plan_id: planId });
    expect(await prisma.followUpEntitlement.count({ where: { patient_id: pid } })).toBe(0);
    const completed = await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(completed.status).toBe(200);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).no_charge_reason).toBe('treatment_session');
  });

  it('pending -> a consultation with no earlier arrival: a new consultation under the 054 rules - it anchors an entitlement and the fee goes on the visit bill', async () => {
    const { pid, apt, visit } = await pendingVisit();
    const done = await send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'consultation' });
    expect(done.status).toBe(200);
    expect(await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ visit_category: 'new_consultation' });
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).visit_category).toBe('new_consultation');
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: apt.id } });
    expect(entitlement).toMatchObject({ patient_id: pid, provider_id: ctx.doctor.id, window_days: 14 });
    expect(Number(entitlement.fee_snapshot)).toBe(200);
    // The consultation is billed on the visit (052), not at check-in.
    await send('post', ctx.doctor.token, `encounters/${visit.id}/complete`);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { encounter_id: visit.id, status: { not: 'cancelled' } }, include: { items: true } });
    expect(invoice.items.some((l) => l.line_kind === 'consultation' && Number(l.total) === 200)).toBe(true);
  });

  it('pending -> a consultation inside the window of an earlier arrival: a follow-up under the 054 rules, dated by the arrival day', async () => {
    const patientId = await newPatient();
    await earlierArrival(patientId, 5, 'new_consultation');
    const { apt, visit } = await pendingVisit(patientId);
    const done = await send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'consultation' });
    expect(done.status).toBe(200);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).visit_category).toBe('follow_up');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).visit_category).toBe('follow_up');
  });

  it('a visit that is no longer pending answers 409, and two classifications at once decide once', async () => {
    const { planId, visit } = await pendingVisit();
    const both = await Promise.all([
      send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'treatment_session', treatment_plan_id: planId }),
      send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'consultation' }),
    ]);
    const statuses = both.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const final = (await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).visit_category;
    expect(['treatment_session', 'new_consultation']).toContain(final);
    const again = await send('put', ctx.doctor.token, `encounters/${visit.id}/classification`, { as: 'consultation' });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msg('encounter.not_pending_classification'));
  });

  it('only for a patient with an open plan whose visit is not linked: any other arrival follows 054 unchanged', async () => {
    // No plan: a new consultation, charged at check-in.
    const plain = await createAppointment(ctx, { status: 'scheduled', patientId: await newPatient(), startTime: nextStart() });
    const plainArrival = await send('post', ctx.receptionist.token, `appointments/${plain.id}/check-in`);
    expect(plainArrival.body.data.status).toBe('awaiting_payment');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: plain.id } })).visit_category).toBe('new_consultation');

    // A draft plan is not open: nothing pending.
    const draftPatient = await newPatient();
    await plan(draftPatient, 'draft');
    const withDraft = await createAppointment(ctx, { status: 'scheduled', patientId: draftPatient, startTime: nextStart() });
    await send('post', ctx.receptionist.token, `appointments/${withDraft.id}/check-in`);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: withDraft.id } })).visit_category).toBe('new_consultation');

    // An open plan and a linked appointment: a session, not pending.
    const patientId = await newPatient();
    const planId = await plan(patientId);
    const linked = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    await send('put', ctx.receptionist.token, `appointments/${linked.id}`, { treatment_plan_id: planId, expected_updated_at: linked.updated_at });
    await send('post', ctx.receptionist.token, `appointments/${linked.id}/check-in`);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: linked.id } })).visit_category).toBe('treatment_session');
  });
  it('before the arrival the Today card predicts it (owner walk 2026-10-31, D6): a session of the plan it is booked for, pending for an unlinked patient with an open plan, no fee either way', async () => {
    const patientId = await newPatient();
    const planId = await plan(patientId);
    const linked = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    await send('put', ctx.receptionist.token, `appointments/${linked.id}`, { treatment_plan_id: planId, expected_updated_at: linked.updated_at });
    const unlinkedPatient = await newPatient();
    await plan(unlinkedPatient);
    const unlinked = await createAppointment(ctx, { status: 'scheduled', patientId: unlinkedPatient, startTime: nextStart() });
    const plain = await createAppointment(ctx, { status: 'scheduled', patientId: await newPatient(), startTime: nextStart() });
    const board = await send('get', ctx.receptionist.token, 'appointments/today');
    const cards = board.body.data.cards as { appointment: { id: string }; visit_category?: string; consultation_fee?: string | null }[];
    const of = (id: string) => cards.find((c) => c.appointment.id === id);
    expect(of(linked.id)?.visit_category).toBe('treatment_session');
    expect(of(unlinked.id)?.visit_category).toBe('pending_classification');
    expect(of(plain.id)?.visit_category).toBe('new_consultation');
    expect(Number(of(linked.id)?.consultation_fee ?? 0)).toBe(0);
    expect(Number(of(unlinked.id)?.consultation_fee ?? 0)).toBe(0);
  });
});
