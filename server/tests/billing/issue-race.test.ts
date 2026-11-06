import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * F1 (audit C5-20): issuing is correct by inspection (`invoice.service.ts` issueInvoice: row lock, then the yearly counter) but no test ran two
 * issues at once. Two properties, each under real parallelism:
 *   - different drafts issued together take different numbers, with no gap and no repeat (a counter that is read and then written would
 *     hand the same number to two invoices, or skip one);
 *   - one draft issued by several callers at once is issued exactly once - the others answer 409 and the draft takes one number only.
 */
describe('billing: parallel issue (C5-20)', () => {
  let ctx: CycleContext;

  const draft = async () => {
    const res = await request(app)
      .post('/api/v1/invoices')
      .set(bearer(ctx.accountant.token))
      .send({ patient_id: ctx.patientId, items: [{ description: 'Line', unit_price: 100 }] });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const issue = (id: string) => request(app).post(`/api/v1/invoices/${id}/issue`).set(bearer(ctx.accountant.token)).send({});
  const sequenceOf = (invoiceNumber: string) => Number(invoiceNumber.split('-').pop());

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('gives six drafts issued at once six different, consecutive numbers', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, draft));
    const results = await Promise.all(ids.map(issue));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const numbers = results.map((r) => r.body.data.invoice_number as string);
    expect(new Set(numbers).size).toBe(6);
    const sequences = numbers.map(sequenceOf).sort((a, b) => a - b);
    // consecutive: the largest minus the smallest is the count less one
    expect(sequences[sequences.length - 1] - sequences[0]).toBe(5);
    // and nothing else of the year's series was given out in between
    const stored = await prisma.invoice.findMany({ where: { id: { in: ids } }, select: { invoice_number: true } });
    expect(stored.map((i) => i.invoice_number).sort()).toEqual([...numbers].sort());
  });

  it('issues one draft exactly once when four callers issue it together', async () => {
    const id = await draft();
    const before = await prisma.invoice.count({ where: { organization_id: ctx.organizationId, invoice_number: { not: null } } });
    const results = await Promise.all([1, 2, 3, 4].map(() => issue(id)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const refused = results.filter((r) => r.status !== 200);
    expect(refused.map((r) => r.status)).toEqual([409, 409, 409]);
    expect(refused.every((r) => r.body.message === msg('invoice.invalid_transition'))).toBe(true);
    // one number was taken, not four
    expect(await prisma.invoice.count({ where: { organization_id: ctx.organizationId, invoice_number: { not: null } } })).toBe(before + 1);
    const stored = await prisma.invoice.findUniqueOrThrow({ where: { id }, select: { status: true, invoice_number: true } });
    expect(stored.status).toBe('issued');
    expect(stored.invoice_number).toBe(results.find((r) => r.status === 200)?.body.data.invoice_number);
  });
});
