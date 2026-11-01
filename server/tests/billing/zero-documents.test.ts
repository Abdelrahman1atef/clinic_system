import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Audit C5-21: a document that moves no money takes no number - an empty draft is not issued (it would become `paid` with an INV
 * number), a procedure credit note for a line that was worth nothing is refused. A draft of lines worth 0 still issues as before (rule 17).
 */
describe('billing: no numbers for nothing (C5-21)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-ZER-${seq}`, first_name: 'Zero', last_name: `Patient${seq}`, phone: `+9665000151${String(seq).padStart(2, '0')}` },
    });
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('an empty manual draft is refused at issue (409) and takes no number', async () => {
    const patient = await newPatient();
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id });
    expect(draft.status).toBe(201);
    const before = await prisma.invoice.count({ where: { invoice_number: { not: null } } });
    const res = await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.no_lines'));
    expect(await prisma.invoice.count({ where: { invoice_number: { not: null } } })).toBe(before);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: draft.body.data.id } })).status).toBe('draft');
  });

  it('a draft whose lines are worth nothing still issues, as paid (rule 17)', async () => {
    const patient = await newPatient();
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'Goodwill', unit_price: '50.00', discount: '50.00' }] });
    expect(draft.status).toBe(201);
    const res = await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('paid');
  });

  it('a procedure credit note for a 0.00 line is refused (422) and takes no CN number', async () => {
    const patient = await newPatient();
    const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
    await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: 'follow_up' } });
    expect((await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const free = await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Free check', unit_price: '0.00' });
    expect(free.status).toBe(201);
    const done = await post(ctx.ownerToken, `encounters/${visit.id}/complete`);
    const invoiceId = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    const before = await prisma.creditNote.count();
    const res = await post(ctx.accountant.token, `invoices/${invoiceId}/credit-notes`, { reason: 'Nothing to give back', procedure_id: free.body.data.id });
    expect(res.status).toBe(422);
    expect(await prisma.creditNote.count()).toBe(before);
  });
});
