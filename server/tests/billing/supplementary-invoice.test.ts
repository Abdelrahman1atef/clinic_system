import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, today, type CycleContext } from '../cycle/fixtures';

interface Line { line_kind: string; description: string; procedure_id: string | null }
interface InvoiceBody { id: string; invoice_number: string | null; status: string; bill_as: string; total: string; patient_balance: string; items: Line[]; provider: { id: string } | null }
interface Card { appointment: { id: string }; invoice: { id: string; status: string; source: string } | null }

/**
 * 052 (MVP v1.50 §12 rules 13, 14, 17, 27, 32, 35, 39; closes owner item A8-2): work added to a visit after its invoice was issued
 * (or paid) is billed once, on a **supplementary** draft — by *Send bill*, by *Close visit* or after an Owner's reopen — never the
 * consultation again, never a procedure already on a live invoice. At most one draft per visit (the database index); numbered when
 * issued (rule 17); attributed to the visit's doctor (rule 32); the billing state, the Today card and *Visits to invoice* show the
 * draft first; the rule-35 consultation row stays on the first invoice.
 */
describe('billing: the supplementary invoice (rule 39)', () => {
  let ctx: CycleContext;
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;
  const live = (encounterId: string) =>
    prisma.invoice.findMany({ where: { encounter_id: encounterId, status: { not: 'cancelled' } }, orderBy: { created_at: 'asc' }, include: { items: { orderBy: { created_at: 'asc' } } } });

  /** An open visit of the fixture doctor (new consultation 200) with a 100 filling, its bill sent, issued and paid in full. */
  const paidVisit = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-SUP-${seq}`, first_name: 'Extra', last_name: `Patient${seq}`, phone: `+9665000524${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const sent = await post(ctx.doctor.token, `encounters/${visit.id}/bill`, { bill_as: 'coverage' });
    expect(sent.status).toBe(201);
    const first = sent.body.data.invoice.id as string;
    const issued = await post(ctx.receptionist.token, `invoices/${first}/issue`);
    expect(issued.status).toBe(200);
    expect((await post(ctx.receptionist.token, `invoices/${first}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' })).status).toBe(201);
    return { id: visit.id, appointmentId: apt.id, first };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('send → issue → pay → a forgotten X-ray → send: a supplementary draft with the X-ray only; the paid invoice is untouched', async () => {
    const v = await paidVisit();
    const before = await invoiceOf(v.first);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).status).toBe(201);
    const res = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ created: true, supplementary: true, invoice: { status: 'draft' } });
    expect(res.body.data.invoice.id).not.toBe(v.first);
    expect((res.body.data.invoice.items as Line[]).map((i) => [i.line_kind, i.description])).toEqual([['procedure', 'X-ray']]);

    const after = await invoiceOf(v.first);
    expect(after).toMatchObject({ status: 'paid', total: before.total, invoice_number: before.invoice_number });
    expect(after.items.map((i) => i.description)).toEqual(before.items.map((i) => i.description));
    const entry = await waitForAudit({ entity_type: 'invoice', entity_id: res.body.data.invoice.id, action: 'create' });
    expect(entry.changes).toMatchObject({ supplementary: { after: true }, bill_as: { after: 'coverage' } });
  });

  it('only issued invoices and nothing new: the send answers the newest unchanged; another route gets the warning', async () => {
    const v = await paidVisit();
    const same = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' });
    expect(same.status).toBe(200);
    expect(same.body.message).toBe(msg('messages.bill_unchanged'));
    expect(same.body.data).toMatchObject({ created: false, unchanged: true, warnings: [], invoice: { id: v.first } });
    const other = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
    expect(other.body.data).toMatchObject({ unchanged: true, warnings: ['billing.route_frozen'], invoice: { id: v.first, bill_as: 'coverage' } });
    expect((await live(v.id)).length).toBe(1);
  });

  it('*Close visit* with work added after the bill was paid prepares the supplementary draft (rule 13)', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Polish', unit_price: '30.00' })).status).toBe(201);
    const closed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(closed.status).toBe(200);
    const invoices = await live(v.id);
    expect(invoices.map((i) => i.status)).toEqual(['paid', 'draft']);
    expect(closed.body.data.invoice_id).toBe(invoices[1].id);
    expect(closed.body.data.billing_state).toMatchObject({ state: 'invoiced', invoice_id: invoices[1].id, invoice_status: 'draft' });
    expect(invoices[1].items.map((i) => i.description)).toEqual(['Polish']);
  });

  it('A8-2: an Owner reopens the closed visit, the doctor adds a service, closes again — billed on a supplementary draft', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    expect((await live(v.id)).length).toBe(1);
    expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Late', unit_price: '5.00' })).status).toBe(201);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    const invoices = await live(v.id);
    expect(invoices.map((i) => [i.status, i.items.map((l) => l.description)])).toEqual([
      ['paid', ['New consultation', 'Filling']],
      ['draft', ['Late']],
    ]);
    // Closing again with nothing new leaves both alone.
    expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    expect((await live(v.id)).length).toBe(2);
  });

  it('*Create invoice* on a closed visit whose invoice is issued prepares the supplementary draft for unbilled work, else answers the invoice', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    const nothingNew = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
    expect(nothingNew.status).toBe(200);
    expect(nothingNew.body.data.id).toBe(v.first);

    expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    await prisma.procedure.create({ data: { encounter_id: v.id, patient_id: (await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).patient_id, provider_id: ctx.doctor.id, name: 'Sealant', unit_price: 40, total_price: 40 } });
    await prisma.encounter.update({ where: { id: v.id }, data: { status: 'completed', end_time: new Date() } });
    const created = await post(ctx.accountant.token, `encounters/${v.id}/invoice`);
    expect(created.status).toBe(201);
    expect((created.body.data.items as Line[]).map((i) => i.description)).toEqual(['Sealant']);
  });

  // Review fix (T040): the reason of a re-completion is worked out over all of the visit's own invoices — an emptied supplementary
  // draft is withdrawn, but the visit stays *invoiced* by its first invoice (never *No charge — covered by plan*).
  it('an emptied supplementary draft is withdrawn at Close visit; the visit stays invoiced by its first invoice, with no reason', async () => {
    const v = await paidVisit();
    const xray = await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' });
    const extra = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' });
    expect(extra.body.data.supplementary).toBe(true);
    expect((await request(app).put(`/api/v1/procedures/${xray.body.data.id}`).set(bearer(ctx.doctor.token)).send({ status: 'cancelled' })).status).toBe(200);
    const closed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(closed.status).toBe(200);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: extra.body.data.invoice.id } })).status).toBe('cancelled');
    expect(closed.body.data.invoice_id).toBe(v.first);
    expect(closed.body.data.billing_state).toMatchObject({ state: 'invoiced', invoice_id: v.first });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).no_charge_reason).toBeNull();
  });

  it('at most one draft per visit: the database refuses a second one (invoices_encounter_draft_key)', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).status).toBe(201);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' })).status).toBe(201);
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: v.first } });
    await expect(
      prisma.invoice.create({ data: { organization_id: row.organization_id, branch_id: row.branch_id, patient_id: row.patient_id, encounter_id: v.id, invoice_date: new Date(), created_by: ctx.userId } })
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('is numbered at issue (rule 17), attributed to the visit\'s doctor (rule 32) and readable by them', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).status).toBe(201);
    const extra = (await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' })).body.data.invoice as InvoiceBody;
    expect(extra.invoice_number).toBeNull();
    const issued = await post(ctx.receptionist.token, `invoices/${extra.id}/issue`);
    expect(issued.body.data.invoice_number).toMatch(/^INV-\d{4}-\d{5}$/);
    expect(issued.body.data.invoice_number).not.toBe((await invoiceOf(v.first)).invoice_number);
    expect(issued.body.data.provider).toMatchObject({ id: ctx.doctor.id });

    const mine = await request(app).get(`/api/v1/invoices?encounter_id=${v.id}`).set(bearer(ctx.doctor.token));
    expect((mine.body.data.items as { id: string }[]).map((i) => i.id).sort()).toEqual([v.first, extra.id].sort());
    expect((await request(app).get(`/api/v1/invoices/${extra.id}`).set(bearer(ctx.doctor.token))).status).toBe(200);
  });

  it('the Today card shows the visit\'s draft first (source visit); the consultation row stays on the first invoice (rule 35)', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).status).toBe(201);
    const extra = (await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'coverage' })).body.data.invoice as InvoiceBody;
    const cards = (await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token))).body.data.cards as Card[];
    expect(cards.find((c) => c.appointment.id === v.appointmentId)?.invoice).toMatchObject({ id: extra.id, status: 'draft', source: 'visit' });

    const consultation = await request(app).get(`/api/v1/encounters/${v.id}/consultation`).set(bearer(ctx.doctor.token));
    expect(consultation.body.data).toMatchObject({ state: 'visit_invoice', amount: '200.00', invoice: { id: v.first } });
  });

  it('*Mark no charge* is refused while any invoice of the visit lives (rule 27)', async () => {
    const v = await paidVisit();
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    const res = await post(ctx.accountant.token, `encounters/${v.id}/no-charge`, { note: 'Courtesy' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.visit_has_invoice'));
  });

  it('*Visits to invoice* lists an open visit whose sent draft waits more than two days, with the draft (rule 27)', async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-SUP-${seq}`, first_name: 'Stale', last_name: 'Draft', phone: `+9665000524${String(seq).padStart(2, '0')}` },
    });
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const sent = await post(ctx.doctor.token, `encounters/${visit.id}/bill`, { bill_as: 'coverage' });
    const draftId = sent.body.data.invoice.id as string;
    // Sent three days before today (the clinic's calendar): older than the two days of rule 27.
    await prisma.invoice.update({ where: { id: draftId }, data: { created_at: new Date(Date.parse(`${today()}T00:00:00.000Z`) - 3 * 86_400_000) } });
    const rows = (await request(app).get('/api/v1/billing/visits-to-invoice?state=stale_draft&take=100').set(bearer(ctx.accountant.token))).body.data.items as {
      encounter_id: string; encounter_status: string; invoice: { id: string } | null;
    }[];
    expect(rows.find((r) => r.encounter_id === visit.id)).toMatchObject({ encounter_status: 'in_progress', invoice: { id: draftId } });
  });
});
