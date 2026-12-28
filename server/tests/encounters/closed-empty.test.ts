import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { msg } from '../setup/i18n';

/**
 * #538 (owner rule, 2026-12-23): a visit with nothing recorded is closable - with a reason. It still bills the consultation by visit
 * category and still counts as a visit, because the patient paid for the consultation anyway; what changes is the guard that used to
 * refuse the close outright. A prescription or chart work is a clinical act, so those visits are not empty and close as they always
 * did. Everything the desk can do before anyone sees the patient (a booked follow-up, a paid consultation at reception) is not the
 * doctor's work and still asks for the reason.
 */
describe('#538: a visit with nothing recorded closes with a reason', () => {
  let ctx: CycleContext;
  let chartId: string;
  let toothId: string;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));

  /** An open visit of today's checked-in appointment with the fixture doctor, with nothing recorded on it. */
  const openEmpty = async () => {
    const apt = await createAppointment(ctx, { status: 'checked_in' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id });
    return { id: visit.id, appointmentId: apt.id };
  };

  const detail = async (id: string) => (await get(ctx.doctor.token, `encounters/${id}`)).body.data;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    // A fee, so the completion has a consultation line to bill (049: a fee nobody chose makes no line). Both fee tables carry
    // it: the arrival fixes the visit's category (054, `arrivalCategoryFor`), and the seeded cycle's earlier visit can make
    // today's a follow-up - the case below asserts the amount it is billed at, so a follow-up must have a fee to assert.
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 200 } });
    // The chart is created, not assumed: GET returns no chart for a patient who has none, so reading first left
    // `chartId` undefined and killed every case in this file in its own setup.
    chartId = (await post(ctx.ownerToken, `patients/${ctx.patientId}/dental-chart`, { chart_type: 'adult' })).body.data.id;
    const teeth = (await get(ctx.ownerToken, `dental-charts/${chartId}/teeth`)).body.data as { id: string; tooth_number: number }[];
    toothId = teeth.find((tooth) => tooth.tooth_number === 3)!.id;
  });
  afterAll(disconnectDb);

  it('refuses an empty close without a reason, names the field, and leaves the visit open', async () => {
    const { id } = await openEmpty();

    const refused = await post(ctx.doctor.token, `encounters/${id}/complete`);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toEqual([{ field: 'reason', message: msg('errors.encounter_empty') }]);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id } })).status).toBe('in_progress');
    // The refusal is the same key the guard always answered with, so a client that only knows that key still understands it.
    expect(refused.body.message).toBe(msg('errors.validation_error'));
  });

  it('closes an empty visit with a reason: the marker is kept, the consultation is billed and the visit counts', async () => {
    const { id } = await openEmpty();

    const done = await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'Came to collect a report; no examination' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({
      status: 'completed',
      closed_empty_reason: 'Came to collect a report; no examination',
      closed_empty_by: ctx.doctor.id,
    });
    expect(done.body.data.closed_empty_at).toBeTruthy();

    // The money path is untouched: the completion made the draft with the consultation line on it.
    const invoiceId = done.body.data.invoice_id as string;
    expect(invoiceId).toBeTruthy();
    const consultation = await prisma.invoiceItem.findFirstOrThrow({ where: { invoice_id: invoiceId, line_kind: 'consultation' } });
    expect(Number(consultation.unit_price)).toBe(200);

    // ...and it counts as a visit.
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: ctx.patientId } });
    expect(patient.last_visit_date).toBeTruthy();
    const completed = await prisma.encounter.findUniqueOrThrow({ where: { id } });
    expect(completed.status).toBe('completed');
    expect(completed.end_time).toBeTruthy();
  });

  it('keeps the reason when the empty visit is reopened, and the next empty close records its own', async () => {
    const { id } = await openEmpty();
    expect((await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'Nothing to record' })).status).toBe(200);

    const reopened = await post(ctx.ownerToken, `encounters/${id}/reopen`, { reason: 'Reopened to check the file' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data).toMatchObject({ status: 'in_progress', closed_empty_reason: 'Nothing to record' });
    expect(reopened.body.data.closed_empty_at).toBeTruthy();

    const again = await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'Still nothing to record' });
    expect(again.status).toBe(200);
    expect(again.body.data.closed_empty_reason).toBe('Still nothing to record');
  });

  it('a visit reopened and then filled with work is no longer an empty close', async () => {
    const { id } = await openEmpty();
    expect((await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'Nothing to record' })).status).toBe(200);
    expect((await post(ctx.ownerToken, `encounters/${id}/reopen`, { reason: 'Reopened to record the examination' })).status).toBe(200);

    await putFresh(app, `/api/v1/encounters/${id}`, ctx.doctor.token, { clinical_notes: 'Examined, nothing found.' });
    const done = await post(ctx.doctor.token, `encounters/${id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data.closed_empty_reason).toBeNull();
    expect(done.body.data.closed_empty_at).toBeNull();
  });

  it('a prescription alone is a clinical act: the visit closes without a reason', async () => {
    const { id } = await openEmpty();
    await prisma.prescription.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
        encounter_id: id, prescriber_id: ctx.doctor.id, created_by: ctx.doctor.id,
      },
    });

    const done = await post(ctx.doctor.token, `encounters/${id}/complete`);
    // The 200 is the assertion: with the prescription uncounted the guard would read this visit as empty and refuse it for a reason.
    expect(done.status).toBe(200);
    expect(done.body.data.closed_empty_reason).toBeNull();
  });

  it('a cancelled prescription is not: the visit still asks for a reason', async () => {
    const { id } = await openEmpty();
    await prisma.prescription.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
        encounter_id: id, prescriber_id: ctx.doctor.id, created_by: ctx.doctor.id, status: 'cancelled', cancelled_at: new Date(),
        // RX7 (`prescriptions_issued_check`) and RX8 (`prescriptions_cancelled_check`): anything that is not a draft carries its
        // number, code and issue time, and a cancellation says when and why. The raw insert must satisfy both, or Postgres
        // refuses the row (23514) before the endpoint is ever called.
        number: 'RX-2026-90001', verification_code: 'E2ECAN01', issued_at: new Date(),
        cancel_reason: 'Patient asked to stop the course',
      },
    });

    expect((await post(ctx.doctor.token, `encounters/${id}/complete`)).status).toBe(400);
  });

  it('chart work alone is a clinical act: the visit closes without a reason', async () => {
    const { id } = await openEmpty();
    const condition = await post(ctx.ownerToken, `teeth/${toothId}/conditions`, { condition: 'caries', severity: 'moderate', surfaces: ['M', 'O'], encounter_id: id });
    expect(condition.status).toBe(201);

    const done = await post(ctx.doctor.token, `encounters/${id}/complete`);
    // As with the prescription above: a chart entry the guard did not count would make this visit empty and the close a 400.
    expect(done.status).toBe(200);
    expect(done.body.data.closed_empty_reason).toBeNull();
  });

  it('a booked follow-up is not the doctor\'s work: the visit still asks for a reason', async () => {
    const { id } = await openEmpty();
    await prisma.encounter.update({ where: { id }, data: { follow_up_needed: true, follow_up_date: new Date(`${todayPlus(7)}T00:00:00.000Z`) } });

    expect((await post(ctx.doctor.token, `encounters/${id}/complete`)).status).toBe(400);
  });

  it('a consultation already paid at the desk still asks for a reason, and the empty close charges no second one', async () => {
    const { id, appointmentId } = await openEmpty();
    const checkIn = await post(ctx.receptionist.token, `appointments/${appointmentId}/invoice`);
    expect(checkIn.status).toBe(201);

    expect((await post(ctx.doctor.token, `encounters/${id}/complete`)).status).toBe(400);

    const done = await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'Paid at the desk, nothing recorded' });
    expect(done.status).toBe(200);
    expect(done.body.data.closed_empty_reason).toBe('Paid at the desk, nothing recorded');
    // No second charge: the consultation stands on the check-in invoice only, and the visit gets no invoice of its own.
    // 037 (rule 29): with nothing else to bill the completion answers with the check-in invoice itself, so the id it returns is
    // that invoice - what matters is that no invoice of the visit carries a consultation, not which id came back.
    const checkInInvoiceId = checkIn.body.data.invoice.id as string;
    expect(done.body.data.invoice_id).toBe(checkInInvoiceId);
    const visitInvoices = await prisma.invoice.findMany({ where: { encounter_id: id }, select: { id: true } });
    expect(visitInvoices).toHaveLength(0);
    const lines = await prisma.invoiceItem.findMany({ where: { invoice_id: { in: visitInvoices.map((invoice) => invoice.id) }, line_kind: 'consultation' } });
    expect(lines).toHaveLength(0);
    const checkInLines = await prisma.invoiceItem.findMany({ where: { invoice_id: checkInInvoiceId, line_kind: 'consultation' } });
    expect(checkInLines).toHaveLength(1);
  });

  it('the detail row does not carry the guard\'s counts, and a reason sent with a recorded visit marks nothing', async () => {
    const { id } = await openEmpty();
    const empty = await detail(id);
    // #538 shipped `counts` here for a screen that would pre-empt the refusal; nothing reads it, so it is gone and the guard keeps its own
    // `_count` on the row it already has. The pin moves with the field rather than pinning a field nobody consumes.
    expect(empty).not.toHaveProperty('counts');

    await putFresh(app, `/api/v1/encounters/${id}`, ctx.doctor.token, { chief_complaint: 'Checkup' });
    const done = await post(ctx.doctor.token, `encounters/${id}/complete`, { reason: 'A reason nobody needs' });
    expect(done.status).toBe(200);
    expect(done.body.data.closed_empty_reason).toBeNull();
  });
});

/** `YYYY-MM-DD` plus `days` calendar days. */
function todayPlus(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
