import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { parseDate } from '../../src/shared/time';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Card { appointment: { id: string }; visit_category: string | null; follow_up_basis: { reason: string; used: number; allowed: number | null; anchor: { date: string } | null } | null }

/**
 * 054 (MVP v1.54 §9 rule 23, FR-001–FR-005, FR-004a/b; owner decisions 2026-10-30 D1–D6): the paid ARRIVAL anchors the follow-up
 * window — whether or not the doctor opened the visit — and fixes the category on the appointment, with the policy of that day
 * (FU-005). Two check-ins at once cannot both take the last free follow-up (FU-008).
 */
describe('billing: the follow-up policy fixed at the arrival (054)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;

  const nextStart = () => `${String(8 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-FUP-${seq}`, first_name: 'Policy', last_name: `Patient${seq}`, phone: `+9665000541${String(seq).padStart(2, '0')}` } })).id;
  };

  /** An earlier arrival (a completed appointment with the category fixed at it and no visit — the doctor never opened it). */
  const earlierArrival = async (patientId: string, daysAgo: number, category: 'new_consultation' | 'follow_up', snapshot: { window: number; free: number | null } | null = null) => {
    seq += 1;
    const day = dayFromToday(-daysAgo);
    return prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, appointment_number: `APT-FUP-${seq}`,
        date: parseDate(day), start_time: '09:00', end_time: '09:30', duration: 30, status: 'completed', visit_category: category, check_in_time: new Date(`${day}T06:00:00.000Z`),
        ...(category === 'new_consultation' && snapshot
          ? { follow_up_entitlement: { create: { organization_id: ctx.organizationId, patient_id: patientId, provider_id: ctx.doctor.id, window_days: snapshot.window, allowed_count: snapshot.free, starts_on: parseDate(day), ends_on: parseDate(dayFromToday(-daysAgo + snapshot.window)) } } }
          : {}),
      },
    });
  };

  const checkIn = (id: string) => post(ctx.receptionist.token, `appointments/${id}/check-in`);
  const stored = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });
  const cards = async () => (await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token))).body.data.cards as Card[];

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // The fixture doctor charges 200 for a new consultation and nothing for a follow-up; the clinic collects first (039 default).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: null } });
  });
  afterAll(disconnectDb);

  it('keeps the issued invoice of a historical free follow-up when it is reopened, sent and completed again (065)', async () => {
    const token = ctx.otherDoctor.token;
    const visit = await startVisit(app, token, { patient_id: await newPatient(), chief_complaint: 'Review' });
    await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'new_consultation' } });
    expect((await post(token, `encounters/${visit.id}/procedures`, { name: 'Filling already billed', unit_price: '100.00' })).status).toBe(201);
    const first = await post(token, `encounters/${visit.id}/complete`);
    const invoiceId = first.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    // Before 065, the issued invoice of a free follow-up contained the paid services only.
    await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'follow_up' } });
    const requested = await post(ctx.accountant.token, `encounters/${visit.id}/invoice`);
    expect(requested.status).toBe(200);
    expect(requested.body.data.id).toBe(invoiceId);
    expect((await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Review existing invoice' })).status).toBe(200);
    const sent = await post(token, `encounters/${visit.id}/bill`, { bill_as: 'cash' });
    expect(sent.status).toBe(200);
    expect(sent.body.data.invoice).toMatchObject({ id: invoiceId, status: 'issued' });
    const completed = await post(token, `encounters/${visit.id}/complete`);
    expect(completed.body.data.invoice_id).toBe(invoiceId);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(1);

    expect((await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Add later treatment' })).status).toBe(200);
    expect((await post(token, `encounters/${visit.id}/procedures`, { name: 'Late polish', unit_price: '20.00' })).status).toBe(201);
    const withNewWork = await post(token, `encounters/${visit.id}/bill`, { bill_as: 'cash' });
    expect(withNewWork.status).toBe(201);
    expect(withNewWork.body.data.invoice.items).toEqual([expect.objectContaining({ description: 'Late polish', line_kind: 'procedure' })]);
  });

  it('US1 / SC-001 (Farida): a paid arrival the doctor never opened anchors the window — the later arrivals are follow-ups, one consultation fee', async () => {
    const patientId = await newPatient();
    await earlierArrival(patientId, 5, 'new_consultation', { window: 14, free: null });
    await earlierArrival(patientId, 2, 'follow_up');
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });

    const res = await checkIn(apt.id);
    expect(res.status).toBe(200);
    // The follow-up fee is 0 → nothing to collect: the patient goes straight to the waiting room.
    expect(res.body.data.status).toBe('checked_in');
    const row = await stored(apt.id);
    expect(row.visit_category).toBe('follow_up');
    // The arrival used the anchor's entitlement: one redemption, slot 1.
    expect(await prisma.followUpRedemption.findMany({ where: { appointment_id: apt.id }, select: { sequence: true } })).toEqual([{ sequence: 1 }]);
  });

  it('US3 / D3: the window passed → the arrival is a new consultation, charged at check-in, and it stores the policy of its day', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: 2 } });
    const patientId = await newPatient();
    await earlierArrival(patientId, 20, 'new_consultation', { window: 14, free: 2 });
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });

    const res = await checkIn(apt.id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('awaiting_payment');
    const row = await stored(apt.id);
    expect(row.visit_category).toBe('new_consultation');
    // It anchors a new entitlement: the policy and the fee of its day, the window dates, nothing redeemed yet.
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: apt.id } });
    expect(entitlement).toMatchObject({ window_days: 14, allowed_count: 2, patient_id: patientId, provider_id: ctx.doctor.id, closed_at: null });
    expect(Number(entitlement.fee_snapshot)).toBe(200);
    expect(entitlement.ends_on.toISOString().slice(0, 10)).toBe(dayFromToday(14));
    expect(await prisma.followUpRedemption.count({ where: { entitlement_id: entitlement.id } })).toBe(0);
  });

  it('D3 / SC-002: 2 follow-ups of the window used → the next arrival is a new consultation', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 30, free_follow_ups: 2 } });
    const patientId = await newPatient();
    await earlierArrival(patientId, 25, 'new_consultation', { window: 30, free: 2 });
    await earlierArrival(patientId, 15, 'follow_up');
    await earlierArrival(patientId, 5, 'follow_up');
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const card = (await cards()).find((c) => c.appointment.id === apt.id);
    expect(card).toMatchObject({ visit_category: 'new_consultation', follow_up_basis: { reason: 'allowance_used', used: 2, allowed: 2 } });
    expect((await checkIn(apt.id)).body.data.status).toBe('awaiting_payment');
    expect((await stored(apt.id)).visit_category).toBe('new_consultation');
  });

  it('FU-005: a policy changed after the anchor does not move its window or count', async () => {
    const patientId = await newPatient();
    // The anchor was made under 14 days / 1 follow-up, 13 days ago; today the clinic says 10 days / 1.
    await earlierArrival(patientId, 13, 'new_consultation', { window: 14, free: 1 });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 10, free_follow_ups: 1 } });
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const card = (await cards()).find((c) => c.appointment.id === apt.id);
    expect(card).toMatchObject({ visit_category: 'follow_up', follow_up_basis: { reason: 'in_window', allowed: 1 } });
  });

  it('D5: treatment sessions never use the allowance', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: 1 } });
    const patientId = await newPatient();
    const anchor = await earlierArrival(patientId, 9, 'new_consultation', { window: 14, free: 1 });
    expect(anchor.id).toBeTruthy();
    for (const daysAgo of [6, 3]) {
      const session = await earlierArrival(patientId, daysAgo, 'follow_up');
      const visit = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `ENC-FUP-${seq}-${daysAgo}`,
          appointment_id: session.id, encounter_date: session.date, start_time: new Date(`${dayFromToday(-daysAgo)}T09:00:00.000Z`), chief_complaint: 'Session',
          status: 'completed', visit_category: 'follow_up',
        },
      });
      await prisma.procedure.create({ data: { encounter_id: visit.id, patient_id: patientId, provider_id: ctx.doctor.id, name: 'Filling', unit_price: 100, total_price: 100 } });
    }
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    expect((await cards()).find((c) => c.appointment.id === apt.id)).toMatchObject({ visit_category: 'follow_up' });
  });

  it('FU-008: two check-ins at once for the last free follow-up — one follow-up, one new consultation', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: 1 } });
    const patientId = await newPatient();
    await earlierArrival(patientId, 4, 'new_consultation', { window: 14, free: 1 });
    const first = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const second = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });

    const [a, b] = await Promise.all([checkIn(first.id), checkIn(second.id)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const categories = [(await stored(first.id)).visit_category, (await stored(second.id)).visit_category].sort();
    expect(categories).toEqual(['follow_up', 'new_consultation']);
  });

  it('a cancelled arrival is no longer an arrival: it does not anchor the window', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: null } });
    const patientId = await newPatient();
    const anchor = await earlierArrival(patientId, 3, 'new_consultation', { window: 14, free: null });
    await prisma.appointment.update({ where: { id: anchor.id }, data: { status: 'cancelled', cancellation_reason: 'Entered by mistake', cancelled_by: ctx.doctor.id } });
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    expect((await cards()).find((c) => c.appointment.id === apt.id)).toMatchObject({ visit_category: 'new_consultation', follow_up_basis: { reason: 'first_visit', anchor: null } });
  });
  it('owner review 2026-10-31: the same slot of an allowance cannot be used twice, and an appointment redeems once', async () => {
    const patientId = await newPatient();
    const anchor = await earlierArrival(patientId, 3, 'new_consultation', { window: 14, free: 2 });
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: anchor.id } });
    const first = await earlierArrival(patientId, 2, 'follow_up');
    const second = await earlierArrival(patientId, 1, 'follow_up');
    await prisma.followUpRedemption.create({ data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: first.id, sequence: 1 } });
    await expect(prisma.followUpRedemption.create({ data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: second.id, sequence: 1 } })).rejects.toThrow();
    await expect(prisma.followUpRedemption.create({ data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: first.id, sequence: 2 } })).rejects.toThrow();
  });
});
