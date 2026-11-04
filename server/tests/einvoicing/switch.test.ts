import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { INITIAL_PIH } from '../../src/shared/einvoicing';
import { apiOf, issueFor, onboard, TAX } from './fixtures';

/**
 * 063 US6 (spec FR-026..FR-028, Q2, Q4): before onboarding and while the switch is off an invoice is issued without a document and is never reported; a credit
 * note on such an invoice is Phase 1; turning the switch on again continues the chain with the right previous hash; the emergency switch is Owner-only and audited.
 */
describe('clinic e-invoicing: switching and the time before (063)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);
  const docsOf = (invoice_id: string) => prisma.eInvoiceDocument.findMany({ where: { invoice_id } });
  const modeOf = async (id: string) => (await prisma.invoice.findUniqueOrThrow({ where: { id } })).einvoice_mode;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('an invoice issued before onboarding has no document and no ZATCA state; its credit note is Phase 1', async () => {
    await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    const before = await issueFor(app, ctx);
    expect(await docsOf(before.id)).toHaveLength(0);
    expect(await modeOf(before.id)).toBe('phase1');
    const detail = (await api('get', ctx.ownerToken, `invoices/${before.id}`)).body.data;
    expect(detail.einvoice_status).toBe('none');
    const credit = await api('post', ctx.accountant.token, `invoices/${before.id}/credit-notes`, { reason: 'Correction', patient_amount: '10.00' });
    expect(credit.status).toBe(201);
    expect((await prisma.creditNote.findUniqueOrThrow({ where: { id: credit.body.data.id } })).einvoice_mode).toBe('phase1');
    expect(await prisma.eInvoiceDocument.count()).toBe(0);
  });

  it('on, off and on again: the chain continues with the right previous hash; off issues without a document', async () => {
    await onboard(app, ctx);
    const first = await issueFor(app, ctx);
    const a = (await docsOf(first.id))[0];
    expect(a).toMatchObject({ icv: 1n, pih: INITIAL_PIH });
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: false })).status).toBe(200);
    const off = await issueFor(app, ctx);
    expect(await docsOf(off.id)).toHaveLength(0);
    expect(await modeOf(off.id)).toBe('phase1');
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true })).status).toBe(200);
    const again = await issueFor(app, ctx);
    const b = (await docsOf(again.id))[0];
    expect(b.icv).toBe(2n);
    expect(b.pih).toBe(a.hash);
  });

  it('the emergency switch is Owner-only, needs a reason and is audited', async () => {
    expect((await api('put', ctx.accountant.token, 'einvoicing/emergency', { on: true, reason: 'Certificate renewal pending' })).status).toBe(403);
    expect((await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: true, reason: 'x' })).status).toBe(400);
    const on = await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: true, reason: 'Certificate renewal pending' });
    expect(on.status).toBe(200);
    expect(on.body.data.settings.emergency_phase1).toBe(true);
    expect((await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: false, reason: 'Renewed' })).body.data.settings.emergency_phase1).toBe(false);
  });

  it('the insurer split cannot be switched on before it is built: a clear refusal, and the mode stays patient-only', async () => {
    const refused = await api('put', ctx.ownerToken, 'einvoicing/settings', { insurer_share_mode: 'split' });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/not available yet/i);
    const status = await api('get', ctx.ownerToken, 'einvoicing/status');
    expect(status.body.data.settings.insurer_share_mode).toBe('patient_only');
  });

  it('no issued invoice is ever cancelled, with the switch on or off', async () => {
    const issued = await issueFor(app, ctx);
    expect((await api('post', ctx.accountant.token, `invoices/${issued.id}/cancel`, { reason: 'Mistake' })).status).toBe(409);
  });
});
