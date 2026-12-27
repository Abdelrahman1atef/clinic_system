import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import * as repo from '../../src/modules/invoice/invoice.repository';

/**
 * Multi-device: two people editing one draft invoice on two machines.
 *
 * The invoice was the one clinical/financial surface with no version check at all - `invoice.repository.ts` wrote with a plain
 * `update({ where: { id } })`, so the second save won silently and the first was gone with no error anywhere. This is the guard, in the same
 * shape as the patient and encounter writes: the writer names the `updated_at` it read, the write happens only while the row is still at that
 * version, and a row that moved answers 409 `errors.stale_write` - the same key every other guarded write uses, with the sentence a
 * receptionist can act on. The care episode's own `errors.stale_update` is a different table and a different sentence, and the two never share
 * a log line.
 *
 * Accepting and refusing, not yet demanding: a write that names no version is still accepted, which is what keeps scripts, imports and the
 * machine paths working until the routes start refusing in the next step.
 */
describe('billing: a draft invoice edited on two machines', () => {
  let ctx: CycleContext;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/invoices/${id}`).set(bearer(token)).send(body);
  const invoiceOf = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  const draft = async () => {
    const created = await post(ctx.receptionist.token, 'invoices', { patient_id: ctx.patientId, items: [{ description: 'Gel', unit_price: 20 }] });
    expect(created.status).toBe(201);
    return created.body.data.id as string;
  };

  it('refuses the second save made on the version it read', async () => {
    const id = await draft();
    const read = await invoiceOf(id);

    const first = await put(ctx.accountant.token, id, { notes: 'first note', expected_updated_at: read.updated_at.toISOString() });
    expect(first.status).toBe(200);

    // The other machine still holds the version it read before the first save.
    const second = await put(ctx.accountant.token, id, { notes: 'second note', expected_updated_at: read.updated_at.toISOString() });
    expect(second.status).toBe(409);
    expect(second.body.message).toBe(msg('errors.stale_write'));

    // And the first note is the one that is there: the refused save changed nothing.
    expect((await invoiceOf(id)).notes).toBe('first note');
  });

  it('accepts a save made on the version that is current', async () => {
    const id = await draft();
    const read = await invoiceOf(id);
    await put(ctx.accountant.token, id, { notes: 'first note', expected_updated_at: read.updated_at.toISOString() });

    // The second machine reloaded, so it names the version it now sees.
    const reloaded = await invoiceOf(id);
    const second = await put(ctx.accountant.token, id, { notes: 'second note', expected_updated_at: reloaded.updated_at.toISOString() });
    expect(second.status).toBe(200);
    expect((await invoiceOf(id)).notes).toBe('second note');
  });

  it('still accepts a write that names no version, until the routes start refusing', async () => {
    const id = await draft();
    expect((await put(ctx.accountant.token, id, { notes: 'no version named' })).status).toBe(200);
    expect((await invoiceOf(id)).notes).toBe('no version named');
  });

  it('refuses the write itself, not only the check before it', async () => {
    // The route checks the version and then writes, and a sequential case can only prove the check. The write is what holds the race - a second
    // writer that slips between the check and the insert - so the compare-and-swap is exercised here on its own: the same row, a version it no
    // longer has, and a write that must not land.
    const id = await draft();
    const read = await invoiceOf(id);
    await put(ctx.accountant.token, id, { notes: 'first note', expected_updated_at: read.updated_at.toISOString() });

    const claimed = await prisma.$transaction((tx) => repo.updateInvoiceIfCurrent(tx, id, read.updated_at, { notes: 'late note' }));
    expect(claimed).toBe(false);
    expect((await invoiceOf(id)).notes).toBe('first note');

    const current = await invoiceOf(id);
    const accepted = await prisma.$transaction((tx) => repo.updateInvoiceIfCurrent(tx, id, current.updated_at, { notes: 'in step' }));
    expect(accepted).toBe(true);
    expect((await invoiceOf(id)).notes).toBe('in step');
  });
});
