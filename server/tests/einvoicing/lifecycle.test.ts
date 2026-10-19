import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { setSandboxFailure } from '../../src/shared/einvoicing/sandbox';
import { runBillingTick } from '../../src/modules/platform-billing/platform-billing.run';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 032 T020 (MVP v1.27 §25 rules B16–B18): a standard e-invoice (buyer with a VAT number) is cleared before the Owner may
 * download it; a provider outage leaves it pending and the billing run retries it; a rejection shows finance the
 * provider's message and is resubmitted from the console; credit notes follow the same path.
 */
let ctx: SeededContext;
let finance: PlatformSessionInfo;
let ownerToken: string;
let planId: string;
let invoiceId: string;

const act = (path: string, body: object) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(finance.token)).send(body);
const ownerInvoice = (id: string) => request(app).get(`/api/v1/subscription/invoices/${id}`).set(bearer(ownerToken));
const invoiceRow = () => prisma.platformInvoice.findUniqueOrThrow({ where: { id: invoiceId } });

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '310123456700003' } });
  planId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } })).id;
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
  await stepUp(app, finance);
  ownerToken = await loginAs(app);
});
afterEach(() => setSandboxFailure('none'));
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('e-invoice lifecycle', () => {
  it('leaves a standard invoice pending during an outage, hidden from the Owner, and clears it on the next run', async () => {
    setSandboxFailure('unavailable');
    const res = await request(app).put(`${PLATFORM_API}/tenants/${ctx.organizationId}/subscription`).set(platformBearer(finance.token)).send({ plan_id: planId, cycle: 'yearly', method: 'bank_transfer', reason: 'Yearly contract' });
    expect(res.status).toBe(200);
    invoiceId = res.body.data.invoice_id;
    expect(await invoiceRow()).toMatchObject({ einvoice_type: 'standard', einvoice_status: 'pending' });
    expect((await ownerInvoice(invoiceId)).status).toBe(409);
    expect((await request(app).get(`${PLATFORM_API}/platform-invoices?einvoice_status=pending`).set(platformBearer(finance.token))).body.data.items.map((i: { id: string }) => i.id)).toContain(invoiceId);

    setSandboxFailure('none');
    expect((await runBillingTick(new Date())).einvoices).toBeGreaterThanOrEqual(1);
    expect(await invoiceRow()).toMatchObject({ einvoice_status: 'cleared' });
    const download = await ownerInvoice(invoiceId);
    expect(download.status).toBe(200);
    expect(download.body.data.einvoice).toMatchObject({ type: 'standard', status: 'cleared' });
  });

  it('shows finance a rejection with the provider\'s message and resubmits it from the console', async () => {
    await prisma.platformInvoice.update({ where: { id: invoiceId }, data: { einvoice_status: 'pending' } });
    setSandboxFailure('reject');
    expect((await act(`/platform-invoices/${invoiceId}/einvoice-retry`, { reason: 'Try again' })).body.data).toMatchObject({ einvoice_status: 'rejected', einvoice_message: expect.stringContaining('VAT number') });
    // The run retries pending documents only — a rejection waits for finance.
    setSandboxFailure('none');
    await runBillingTick(new Date());
    expect((await invoiceRow()).einvoice_status).toBe('rejected');
    const detail = await request(app).get(`${PLATFORM_API}/platform-invoices/${invoiceId}`).set(platformBearer(finance.token));
    expect(detail.body.data.einvoice_message).toContain('VAT number');
    expect((await act(`/platform-invoices/${invoiceId}/einvoice-retry`, { reason: 'Buyer VAT corrected' })).body.data.einvoice_status).toBe('cleared');
    expect((await act(`/platform-invoices/${invoiceId}/einvoice-retry`, { reason: 'Again' })).status).toBe(409);
  });

  it('submits a credit note as an e-invoice too, retried by the run after an outage', async () => {
    const paid = await act(`/platform-invoices/${invoiceId}/mark-paid`, { reference: 'SNB-1', reason: 'Transfer received' });
    expect(paid.status).toBe(200);
    setSandboxFailure('unavailable');
    const refund = await act(`/platform-payments/${paid.body.data.payment_id}/refund`, { amount: '100.00', reason: 'Goodwill' });
    expect(refund.status).toBe(200);
    const note = await prisma.platformCreditNote.findUniqueOrThrow({ where: { id: refund.body.data.credit_note_id } });
    expect(note).toMatchObject({ einvoice_type: 'standard', einvoice_status: 'pending' });
    expect(note.einvoice_qr).toEqual(expect.any(String));
    setSandboxFailure('none');
    await runBillingTick(new Date());
    expect((await prisma.platformCreditNote.findUniqueOrThrow({ where: { id: note.id } })).einvoice_status).toBe('cleared');
  });
});
