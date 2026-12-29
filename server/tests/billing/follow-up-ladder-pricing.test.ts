import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { parseDate } from '../../src/shared/time';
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
    const res = await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`);
    expect(res.status).toBe(200);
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
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { follow_up_window_days: 14, free_follow_ups: 2 } });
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
   * The case that will bite a real clinic: the visit was follow-up 2 and was invoiced at 60, then its number changed. The invoice
   * keeps the line it was issued with - an issued invoice is a record, not a view - and the next pricing reads the new number.
   */
  it('prices a renumbered follow-up by its new number, and leaves the issued invoice alone', async () => {
    const patientId = await newPatient();
    await anchor(patientId);
    const first = await arriveFollowUp(patientId);
    expect(first.sequence).toBe(1);
    const second = await arriveFollowUp(patientId);
    expect(second.sequence).toBe(2);

    // The desk collects the second follow-up at 60 before anything moves.
    const invoice = await post(ctx.receptionist.token, `appointments/${second.appointment.id}/invoice`);
    expect(invoice.status).toBeLessThan(300);
    const issued = await prisma.invoice.findFirstOrThrow({ where: { appointment_id: second.appointment.id }, include: { items: true } });
    const line = issued.items.find((item) => item.line_kind === 'consultation');
    expect(line).toBeDefined();
    const issuedTotal = line!.total.toString();

    // The anchor moves: a later consultation is now what the window counts from, so this visit is the first follow-up again.
    const laterAnchor = await anchor(patientId, 1);
    const entitlement = await prisma.followUpEntitlement.findUniqueOrThrow({ where: { anchor_appointment_id: laterAnchor.id } });
    await prisma.followUpRedemption.deleteMany({ where: { appointment_id: second.appointment.id } });
    await prisma.followUpRedemption.create({
      data: { organization_id: ctx.organizationId, entitlement_id: entitlement.id, appointment_id: second.appointment.id, sequence: 1 },
    });

    // The visit is priced by the number it holds now...
    expect(await feeOf(patientId, second.appointment.id)).toBe('30.00');
    // ...and the invoice the clinic already gave the patient did not move.
    const after = await prisma.invoice.findFirstOrThrow({ where: { id: issued.id }, include: { items: true } });
    expect(after.items.find((item) => item.line_kind === 'consultation')!.total.toString()).toBe(issuedTotal);
  });
});
