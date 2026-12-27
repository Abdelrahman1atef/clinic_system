import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { parseDate } from '../../src/shared/time';
import * as coverage from '../../src/modules/patient/patient.coverage.service';
import * as organizationService from '../../src/modules/organization/organization.service';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Card { appointment: { id: string }; visit_category: string | null; consultation_fee: string | null }

/**
 * 052 (MVP v1.50 §9 rule 23 *Allowance*, §12 rules 14, 27, 28, 30; owner decisions 2026-10-28 D1a–c): with one free follow-up per
 * consultation the second review in the window is a new consultation — its fee is collected at check-in (rule 28), asked of a
 * walk-in (§8 rule 22) and shown on the board (`consultation_fee`) — and it starts a new window. Treatment sessions (a service
 * done) never use the allowance; the exceptions stay the 100 % discount (rule 30) and *Mark no charge* (rule 27). A clinic created
 * from v1.50 on starts with 1; one that existed keeps no limit. Billing maths (rule 14's fee) is unchanged.
 */
describe('billing: free follow-ups in the window (052)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const nextStart = () => `${String(8 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  const newPatient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-FFU-${seq}`, first_name: 'Allowance', last_name: `Patient${seq}`, phone: `+9665000521${String(seq).padStart(2, '0')}` },
      })
    ).id;
  };

  /** A completed past visit with the fixture doctor, written straight to the database (noon Riyadh of that day). */
  const pastVisit = async (patientId: string, daysAgo: number, category: 'new_consultation' | 'follow_up', withService = false) => {
    seq += 1;
    const day = dayFromToday(-daysAgo);
    const visit = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: `ENC-FFU-${seq}`,
        encounter_date: parseDate(day), start_time: new Date(`${day}T09:00:00.000Z`), end_time: new Date(`${day}T09:30:00.000Z`),
        chief_complaint: 'Review', status: 'completed', visit_category: category,
      },
    });
    if (withService) {
      await prisma.procedure.create({ data: { encounter_id: visit.id, patient_id: patientId, provider_id: ctx.doctor.id, name: 'Filling', unit_price: 100, total_price: 100 } });
    }
    return visit;
  };

  /** A patient whose consultation 8 days ago was followed by a free review 4 days ago — the allowance of 1 is used. */
  const allowanceUsed = async () => {
    const patientId = await newPatient();
    await pastVisit(patientId, 8, 'new_consultation');
    const review = await pastVisit(patientId, 4, 'follow_up');
    return { patientId, review };
  };

  const cards = async (token: string) => (await request(app).get('/api/v1/appointments/today').set(bearer(token))).body.data.cards as Card[];

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // The fixture doctor charges 200 for a new consultation and nothing for a follow-up; the clinic collects first (039 default).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 1 } });
  });
  afterAll(disconnectDb);

  it('a clinic created from v1.50 on starts with one free follow-up; one that existed before (no row default) keeps no limit', async () => {
    const made = await organizationService.createOrganization({ name: 'Allowance Clinic', timezone: 'Asia/Riyadh', currency: 'SAR', country: 'SA' });
    expect(made.free_follow_ups).toBe(1);
    const existing = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Older Clinic', email: 'older@test.clinic', phone: '+966500005299' } });
    expect(existing.free_follow_ups).toBeNull();
  });

  it('the second review in the window is charged at check-in as a new consultation (rule 28)', async () => {
    const { patientId } = await allowanceUsed();
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const res = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(res.status).toBe(201);
    expect(res.body.data.invoice.items.map((l: { line_kind: string; unit_price: string; description: string }) => [l.line_kind, l.unit_price, l.description])).toEqual([
      ['consultation', '200.00', 'New consultation'],
    ]);
  });

  it('the board shows the card as a new consultation with its fee to collect', async () => {
    const { patientId } = await allowanceUsed();
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const card = (await cards(ctx.receptionist.token)).find((c) => c.appointment.id === apt.id);
    expect(card).toMatchObject({ visit_category: 'new_consultation', consultation_fee: '200.00' });
  });

  it('a walk-in after the allowance asks for the fee: the booking answer says 200 and the doctor\'s own walk-in goes through the desk', async () => {
    const { patientId } = await allowanceUsed();
    const answer = await request(app).get('/api/v1/appointments/visit-category').query({ patient_id: patientId, provider_id: ctx.doctor.id }).set(bearer(ctx.receptionist.token));
    expect(answer.body.data).toMatchObject({ category: 'new_consultation', consultation_fee: '200.00', free_follow_ups: 1 });
    const walkIn = await post(ctx.doctor.token, 'encounters', { patient_id: patientId, chief_complaint: 'Pain' });
    expect(walkIn.status).toBe(409);
    expect(walkIn.body.message).toBe(msg('encounter.walk_in_payment_required'));
  });

  it('issues the first free review at check-in without a payment or a duplicate consultation', async () => {
    const patientId = await newPatient();
    await pastVisit(patientId, 6, 'new_consultation');
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const res = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(res.status).toBe(201);
    const id = res.body.data.invoice.id as string;
    expect(res.body.data.invoice).toMatchObject({
      status: 'draft', total: '0.00',
      items: [{ line_kind: 'consultation', description: 'Follow-up consultation', unit_price: '0.00' }],
    });
    const issued = await post(ctx.receptionist.token, `invoices/${id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.data).toMatchObject({ status: 'paid', patient_balance: '0.00' });
    expect(await prisma.payment.count({ where: { invoice_id: id } })).toBe(0);
    const retry = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(retry.status).toBe(200);
    expect(retry.body.data).toMatchObject({ created: false, invoice: { id, status: 'paid' } });

    const checkedIn = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
    expect(checkedIn.status).toBe(200);
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Review' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(0);
  });

  it('rejects a check-in invoice when the visit bills its free consultation during preparation', async () => {
    const patientId = await newPatient();
    await pastVisit(patientId, 6, 'new_consultation');
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
    await prisma.appointment.update({ where: { id: apt.id }, data: { visit_category: 'follow_up' } });
    const coverageOn = coverage.coverageOn;
    const read = jest.spyOn(coverage, 'coverageOn').mockImplementationOnce(async (...args) => {
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Review' });
      const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
      expect(done.status).toBe(200);
      expect(done.body.data.invoice_id).toEqual(expect.any(String));
      return coverageOn(...args);
    });
    try {
      const res = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.visit_already_invoiced'));
      expect(await prisma.invoice.count({ where: { appointment_id: apt.id } })).toBe(0);
    } finally {
      read.mockRestore();
    }
  });

  it('records a free follow-up on a zero invoice without a payment (065)', async () => {
    const patientId = await newPatient();
    await pastVisit(patientId, 6, 'new_consultation');
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
    await prisma.appointment.update({ where: { id: apt.id }, data: { visit_category: 'follow_up' } });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Review' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data.invoice_id).toEqual(expect.any(String));
    const id = done.body.data.invoice_id as string;
    const shown = await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token));
    expect(shown.body.data).toMatchObject({ status: 'draft', total: '0.00', items: [{ line_kind: 'consultation', description: 'Follow-up consultation', unit_price: '0.00' }] });
    const issued = await post(ctx.accountant.token, `invoices/${id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.data).toMatchObject({ status: 'paid', total: '0.00', patient_balance: '0.00' });
    expect(await prisma.payment.count({ where: { invoice_id: id } })).toBe(0);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(1);
  });

  it('treatment sessions (a service done) never use the allowance: the next visit is still a free follow-up', async () => {
    const patientId = await newPatient();
    await pastVisit(patientId, 9, 'new_consultation', true);
    await pastVisit(patientId, 6, 'follow_up', true);
    await pastVisit(patientId, 3, 'follow_up', true);
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
    const card = (await cards(ctx.receptionist.token)).find((c) => c.appointment.id === apt.id);
    expect(card).toMatchObject({ visit_category: 'follow_up', consultation_fee: '0.00' });
  });

  it('the charged visit starts a new window: the visit after it is a free follow-up again; the older review keeps its category', async () => {
    const { patientId, review } = await allowanceUsed();
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Review' });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).visit_category).toBe('new_consultation');
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/complete`)).status).toBe(200);

    const next = await request(app).get('/api/v1/appointments/visit-category').query({ patient_id: patientId, provider_id: ctx.doctor.id }).set(bearer(ctx.receptionist.token));
    expect(next.body.data).toMatchObject({ category: 'follow_up', anchor: { appointment_id: apt.id }, follow_ups_since: 0 });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: review.id } })).visit_category).toBe('follow_up');
  });

  it('the exceptions stay: a 100 % discount leaves nothing to pay; *Mark no charge* waives the charged visit', async () => {
    const first = await allowanceUsed();
    const apt = await createAppointment(ctx, { status: 'scheduled', patientId: first.patientId, startTime: nextStart() });
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    const discounted = await putFresh(app, `/api/v1/invoices/${created.body.data.invoice.id}`, ctx.ownerToken, { discount_type: 'percentage', discount_amount: 100 });
    expect(discounted.status).toBe(200);
    expect(discounted.body.data.patient_balance).toBe('0.00');

    const second = await allowanceUsed();
    const chair = await createAppointment(ctx, { status: 'checked_in', patientId: second.patientId, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: chair.id, chief_complaint: 'Review' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const draftId = done.body.data.invoice_id as string;
    expect(draftId).toEqual(expect.any(String));
    expect((await post(ctx.accountant.token, `invoices/${draftId}/cancel`, { reason: 'Courtesy review' })).status).toBe(200);
    const waived = await post(ctx.accountant.token, `encounters/${visit.id}/no-charge`, { note: 'Courtesy review' });
    expect(waived.status).toBe(200);
    expect(waived.body.data.billing_state).toMatchObject({ state: 'no_charge', reason: 'waived' });
  });

  it('no limit (NULL, a clinic from before v1.50): the second review stays a free follow-up, as before', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: null } });
    try {
      const { patientId } = await allowanceUsed();
      const apt = await createAppointment(ctx, { status: 'scheduled', patientId, startTime: nextStart() });
      const card = (await cards(ctx.receptionist.token)).find((c) => c.appointment.id === apt.id);
      expect(card).toMatchObject({ visit_category: 'follow_up', consultation_fee: '0.00' });
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { free_follow_ups: 1 } });
    }
  });
});
