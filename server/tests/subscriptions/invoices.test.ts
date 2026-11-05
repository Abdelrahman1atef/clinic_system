import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import { setSandboxFailure } from '../../src/shared/einvoicing/sandbox';
import { decodeTlv } from '../../src/shared/einvoicing/tlv';
import { INITIAL_PIH } from '../../src/shared/einvoicing/chain';

/** 032 (MVP v1.27 §25 rules B15–B18): platform invoices, numbering, the ZATCA chain, credit notes and void rules. */
const line = (amount: number) => ({ description: 'Clinic plan — monthly', description_ar: 'باقة العيادة — شهري', unit_halalas: amount, amount_halalas: amount });

describe('platform invoices', () => {
  let ctx: SeededContext;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const draft = (amount = 29900) => as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual', lines: [line(amount)] }));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { address: 'Olaya St', city: 'Riyadh', country: 'SA' } });
  });
  afterEach(() => setSandboxFailure('none'));
  afterAll(disconnectDb);

  it('drafts with VAT at 15 % on the subtotal', async () => {
    const d = await draft();
    expect(d).toMatchObject({ status: 'draft', number: null });
    expect([String(d.subtotal), String(d.vat_amount), String(d.total)]).toEqual(['299', '44.85', '343.85']);
    expect(d.lines).toHaveLength(1);
  });

  it('issues a simplified invoice for a clinic without a VAT number: numbered, chained, QR, reported', async () => {
    // A reset database has no chain row until the first document creates it with the initial hash.
    const chainBefore = (await prisma.eInvoiceChain.findUnique({ where: { id: 1 } })) ?? { counter: 0n, last_hash: INITIAL_PIH };
    const issued = await as(async () => invoices.issue((await draft()).id, ctx.organizationId, new Date('2026-11-01T09:00:00Z')));
    expect(issued.number).toMatch(/^PINV-2026-\d{5}$/);
    expect(issued).toMatchObject({ status: 'issued', einvoice_type: 'simplified', einvoice_status: 'reported' });
    expect(issued.einvoice_icv).toBe(chainBefore.counter + 1n);
    expect(issued.einvoice_pih).toBe(chainBefore.counter === 0n ? INITIAL_PIH : chainBefore.last_hash);
    expect((issued.buyer as { name: string; city: string }).city).toBe('Riyadh');
    expect([...decodeTlv(issued.einvoice_qr!).keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(invoices.downloadable(issued)).toBe(true);
    const chainAfter = await prisma.eInvoiceChain.findUniqueOrThrow({ where: { id: 1 } });
    expect(chainAfter).toMatchObject({ counter: issued.einvoice_icv, last_hash: issued.einvoice_hash });
  });

  it('issues a standard invoice for a clinic with a VAT number, cleared, and keeps the chain and numbers in sequence', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '311111111111113' } });
    const first = await as(async () => invoices.issue((await draft()).id, ctx.organizationId));
    const second = await as(async () => invoices.issue((await draft(10000)).id, ctx.organizationId));
    expect(first).toMatchObject({ einvoice_type: 'standard', einvoice_status: 'cleared' });
    expect(Number(second.number!.slice(-5))).toBe(Number(first.number!.slice(-5)) + 1);
    expect(second.einvoice_icv).toBe(first.einvoice_icv! + 1n);
    expect(second.einvoice_pih).toBe(first.einvoice_hash);
  });

  it('leaves an invoice pending when the provider is unreachable, and a standard one is not downloadable until cleared', async () => {
    setSandboxFailure('unavailable');
    const pending = await as(async () => invoices.issue((await draft()).id, ctx.organizationId));
    expect(pending).toMatchObject({ status: 'issued', einvoice_status: 'pending', einvoice_type: 'standard' });
    expect(invoices.downloadable(pending)).toBe(false);
    setSandboxFailure('none');
    const cleared = await as(() => invoices.submitInvoice(pending));
    expect(cleared.einvoice_status).toBe('cleared');
    expect(invoices.downloadable(cleared)).toBe(true);
  });

  // Audit FIN-15 (D18): an issued invoice took a place in the chain whatever its report says - it is credited, never voided.
  it('refuses to void an issued invoice whose report is still pending or was refused, and only a draft is voided', async () => {
    setSandboxFailure('unavailable');
    const pending = await as(async () => invoices.issue((await draft()).id, ctx.organizationId));
    setSandboxFailure('none');
    expect(pending).toMatchObject({ status: 'issued', einvoice_status: 'pending' });
    await expect(as(() => invoices.voidInvoice(pending.id, ctx.organizationId, 'Wrong'))).rejects.toMatchObject({ status: 409, messageKey: 'errors.platform_invoice_issued' });
    expect((await prisma.platformInvoice.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('issued');
    setSandboxFailure('reject');
    const refused = await as(async () => invoices.issue((await draft()).id, ctx.organizationId));
    setSandboxFailure('none');
    expect(refused).toMatchObject({ status: 'issued', einvoice_status: 'rejected' });
    await expect(as(() => invoices.voidInvoice(refused.id, ctx.organizationId, 'Wrong'))).rejects.toMatchObject({ status: 409 });
    // the console's way out is the credit note, which the pending invoice can take
    const note = await as(() => invoices.creditNote(pending.id, ctx.organizationId, { total_halalas: 5000, reason: 'Issued by mistake' }));
    expect(note.number).toMatch(/^PCN-/);
  });

  it('voids only what was never shared, and credits a shared invoice instead', async () => {
    const d = await draft();
    expect((await as(() => invoices.voidInvoice(d.id, ctx.organizationId, 'Duplicate'))).status).toBe('void');
    const shared = await as(async () => invoices.issue((await draft()).id, ctx.organizationId));
    await expect(as(() => invoices.voidInvoice(shared.id, ctx.organizationId, 'Wrong'))).rejects.toMatchObject({ status: 409 });
    const note = await as(() => invoices.creditNote(shared.id, ctx.organizationId, { total_halalas: 10000, reason: 'Goodwill' }));
    expect(note.number).toMatch(/^PCN-\d{4}-\d{5}$/);
    expect([String(note.subtotal), String(note.vat_amount), String(note.total)]).toEqual(['86.96', '13.04', '100']);
    expect(note).toMatchObject({ einvoice_type: 'standard', einvoice_status: 'cleared' });
    await expect(as(() => invoices.creditNote(shared.id, ctx.organizationId, { total_halalas: 30000, reason: 'Too much' }))).rejects.toMatchObject({ status: 400 });
  });
});
