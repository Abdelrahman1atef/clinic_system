import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { apiOf, onboard, issueFor, TAX } from './fixtures';

/**
 * 063 (planner review of the print, Annex 2): the seller on a printed e-invoice is the seller of ITS signed document - snapshotted at issue - so a reprint
 * after the clinic changes its VAT number, name or address still matches the XML and the QR. A credit note carries its own snapshot.
 */
describe('clinic e-invoicing: the seller of a document is fixed at issue (063)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);
  const CHANGED = { ...TAX, vat_number: '300000000000003', legal_name: 'عيادة جديدة', legal_name_en: 'New Clinic', address_street: 'Other Street', address_city: 'Jeddah' };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    await onboard(app, ctx);
  });
  afterAll(disconnectDb);

  const documentsOf = async (invoiceId: string) => {
    const res = await api('get', ctx.ownerToken, `invoices/${invoiceId}`);
    expect(res.status).toBe(200);
    return res.body.data.einvoice as { documents: { id: string; credit_note_id: string | null; seller: Record<string, unknown> }[] };
  };

  it('keeps the old seller on a reprint after the settings change, and gives a later credit note the new one', async () => {
    const inv = await issueFor(app, ctx);
    expect(inv.status).toBe(200);
    const before = await documentsOf(inv.id);
    expect(before.documents).toHaveLength(1);
    expect(before.documents[0].seller).toEqual({
      name: TAX.legal_name, name_en: TAX.legal_name_en, vat_number: TAX.vat_number, cr_number: null,
      address: { building: '1234', street: 'King Fahd Road', district: 'Olaya', city: 'Riyadh', postal: '12345' }, timezone: expect.any(String),
    });
    // the snapshot is what the signed XML says
    const stored = await prisma.eInvoiceDocument.findFirstOrThrow({ where: { invoice_id: inv.id } });
    expect(stored.xml).toContain(TAX.vat_number);

    expect((await api('put', ctx.ownerToken, 'einvoicing/settings', CHANGED)).status).toBe(200);

    const after = await documentsOf(inv.id);
    expect(after.documents[0].seller).toEqual(before.documents[0].seller);

    const credit = await api('post', ctx.accountant.token, `invoices/${inv.id}/credit-notes`, { reason: 'Price correction', patient_amount: '50.00' });
    expect(credit.status).toBe(201);
    const withNote = await documentsOf(inv.id);
    const note = withNote.documents.find((d) => d.credit_note_id === credit.body.data.id);
    expect(note?.seller).toMatchObject({ name: CHANGED.legal_name, vat_number: CHANGED.vat_number, address: { street: 'Other Street', city: 'Jeddah' } });
    expect(withNote.documents.find((d) => d.credit_note_id === null)?.seller).toEqual(before.documents[0].seller);
  });
});
