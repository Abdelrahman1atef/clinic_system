import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { parseDate } from '../../src/shared/time';
import { msg } from '../setup/i18n';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Owner decision 2026-12-29: a follow-up is priced by its number inside the window. The number is the redemption the arrival
 * wrote (`FollowUpRedemption.sequence`), so the price and the slot a visit took cannot disagree, and a visit whose number changes
 * - a reclassification, a moved anchor - is priced by the number it holds now while the invoice already issued keeps its line.
 *
 * The settings half (the ladder written, read and refused) is `follow-up-ladder.test.ts`.
 */
describe('billing: a follow-up is priced by its number in the window', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;

  const nextStart = () => `${String(9 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const put = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);

  const newPatient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-LAD-${seq}`, first_name: 'Ladder', last_name: `Patient${seq}`, phone: `+9665000741${String(seq).padStart(2, '0')}` },
      })
    ).id;
  };

  /** The consultation that anchors the window: a completed arrival three days ago, with the policy of its day frozen on it. */
  const anchor = async (patientId: string, daysAgo = 3) => {
    seq += 1;
    const day = dayFromToday(-daysAgo);
    return prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, appointment_number: `APT-LAD-${seq}`,
        date: parseDate(day), start_time: '08:00', end_time: '08:30', duration: 30, status: 'completed', visit_category: 'new_consultation',
        check_in_time: new Date(`${day}T06:00:00.000Z`),
        follow_up_entitlement: {
          create: {
            organization_id: ctx.organizationId, patient_id: patientId, provider_id: ctx.doctor.id,
            window_days: 14, allowed_count: 2, starts_on: parseDate(day), ends_on: parseDate(dayFromToday(-daysAgo + 14)),
          },
        },
      },
    });
  };

  /** A follow-up arrival: the desk checks the patient in, which is what writes its redemption and its number. */
  const arriveFollowUp = async (patientId: string) => {
    const apt = await createAppointment(ctx, { patientId, startTime: nextStart() });
    // A patient's second follow-up on the same day is a second arrival today, and the desk refuses that unless it is confirmed - correctly. The
    // confirmation is what this fixture has to give, because the case is about the price the second follow-up carries, not about the desk's rule.
    const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`, { confirm_second_arrival: true });
    // The code, not only the status: a 409 here is either the desk's payment rule or a booking that cannot be checked in at all, and the two are different
    // bugs - one in this fixture, one in the pricing path - so the refusal has to say which before anyone guesses.
    if (res.status !== 200) throw new Error(`check-in failed (${res.status}): ${JSON.stringify(res.body)}`);
    const stored = await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } });
    expect(stored.visit_category).toBe('follow_up');
    const redemption = await prisma.followUpRedemption.findUnique({ where: { appointment_id: apt.id } });
    expect(redemption).not.toBeNull();
    return { appointment: apt, sequence: redemption!.sequence };
  };

  /** The fee rule 14 answers for that visit - what the desk quotes and what the invoice charges. */
  const feeOf = async (patientId: string, appointmentId: string) => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patientId, appointment_id: appointmentId, chief_complaint: 'Review' });
    const res = await get(ctx.doctor.token, `encounters/${visit.id}/consultation`);
    expect(res.status).toBe(200);
    return res.body.data.fee as string | null;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // The clinic holds two follow-ups in a 14-day window, prices the first 30 and the second 60, and the doctor has no fee of their own.
    // The desk's payment-before-the-waiting-room rule is off for this file (039, on by default): what it measures is the price the doctor's screen quotes
    // for a numbered follow-up, and a clinic that collects at the desk would make every case here a case about the desk instead.
    await prisma.organization.update({
      where: { id: ctx.organizationId },
      data: { follow_up_window_days: 14, free_follow_ups: 2, checkin_payment_required: false },
    });
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: null } });
    const saved = await request(app)
      .put('/api/v1/billing-settings')
      .set(bearer(ctx.ownerToken))
      .send({ default_follow_up_fee: 10, follow_up_fees: [{ sequence: 1, amount: 30 }, { sequence: 2, amount: 60 }] });
    expect(saved.status).toBe(200);
  });
  afterAll(disconnectDb);

  it('prices the first follow-up at its number and the second at its own', async () => {
    const patientId = await newPatient();
    await anchor(patientId);

    const first = await arriveFollowUp(patientId);
    expect(first.sequence).toBe(1);
    expect(await feeOf(patientId, first.appointment.id)).toBe('30.00');

    const second = await arriveFollowUp(patientId);
    expect(second.sequence).toBe(2);
    expect(await feeOf(patientId, second.appointment.id)).toBe('60.00');
  });

  it('lets the doctor\u2019s own follow-up fee win over the clinic\u2019s ladder', async () => {
    const patientId = await newPatient();
    await anchor(patientId);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { follow_up_fee: 99 } });
    try {
      const first = await arriveFollowUp(patientId);
      expect(await feeOf(patientId, first.appointment.id)).toBe('99.00');
    } finally {
      await prisma.user.update({ where: { id: ctx.doctor.id }, data: { follow_up_fee: null } });
    }
  });

  /**
   * The case that will bite a real clinic: the visit was follow-up 2 and its invoice was issued and paid at 60, then its number
   * changed. The invoice keeps the price it was issued at - an issued invoice is a record, not a view - and the attempt to change
   * it afterwards is refused rather than quietly repricing the patient.
   */
  it('keeps the price it issued at when the follow-up is renumbered, and refuses to change the invoice afterwards', async () => {
    const patientId = await newPatient();
    await anchor(patientId);
    const first = await arriveFollowUp(patientId);
    const second = await arriveFollowUp(patientId);
    expect(first.sequence).toBe(1);
    expect(second.sequence).toBe(2);

    // The desk prepares the invoice and it is issued and paid: the patient has been charged 60 for the second follow-up.
    const prepared = await post(ctx.receptionist.token, `appointments/${second.appointment.id}/invoice`);
    expect(prepared.status).toBe(201);
    // The appointment's invoice answers `{ invoice, created }` - the route's own shape, not the invoice at the top. Reading `data.id` here sent
    // `invoices/undefined/issue`, and the id check refused it with a 422 that looked exactly like a pricing refusal.
    const invoiceId = prepared.body.data.invoice?.id as string | undefined;
    if (!invoiceId) throw new Error(`the appointment's invoice answered ${prepared.status} without an invoice id: ${JSON.stringify(prepared.body.data)}`);
    const issued = await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`);
    // A refusal has to name itself, and only its code and message are kept: the body could carry a patient's data into a log.
    if (issued.status >= 300) throw new Error(`the invoice could not be issued (${issued.status}): ${JSON.stringify({ message: issued.body?.message, code: issued.body?.error?.code })}`);
    const paid = await post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount: 60, payment_method: 'cash' });
    if (paid.status >= 300) throw new Error(`the invoice could not be paid (${paid.status}): ${JSON.stringify({ message: paid.body?.message, code: paid.body?.error?.code })}`);

    // The price is stated here as the number the rule gives, not read back and compared with itself.
    const lineOf = async () => {
      const line = await prisma.invoiceItem.findFirstOrThrow({ where: { invoice_id: invoiceId, line_kind: 'consultation' } });
      return Number(line.total);
    };
    expect(await lineOf()).toBe(60);

    // The anchor moves: a later consultation is now what the window counts from, so this visit is the first follow-up again.
    const laterAnchor = await anchor(patientId, 1);
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: laterAnchor.id } });
    await prisma.followUpRedemption.deleteMany({ where: { appointment_id: second.appointment.id } });
    await prisma.followUpRedemption.create({
      data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: second.appointment.id, sequence: 1 },
    });

    // The visit is priced by the number it holds now...
    expect(await feeOf(patientId, second.appointment.id)).toBe('30.00');

    // ...and the invoice the clinic already gave the patient cannot be repriced: it is not a draft any more.
    // The route refuses a write that names no version - 428 `errors.expected_version_required` - before it looks at the invoice's state, and that order is
    // deliberate (`shared/version.ts`): a write that names nothing cannot be told apart from one made on a screen left open since yesterday. Naming the
    // version this case read is what lets it reach the refusal it is actually about, the invoice's immutability.
    const held = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const refused = await put(ctx.receptionist.token, `invoices/${invoiceId}`, { notes: 'changed after the move', expected_updated_at: held.updated_at.toISOString() });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('billing.invoice_not_draft'));
    expect(await lineOf()).toBe(60);
  });
});
