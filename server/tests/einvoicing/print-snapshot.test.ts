import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { ksaStamp } from '../../src/shared/einvoicing';
import { decodeTlv } from '../../src/shared/einvoicing/tlv';
import { CITIZEN_EXEMPTION } from '../../src/modules/clinic-einvoice/clinic-einvoice.constants';
import { apiOf, onboard, TAX } from './fixtures';

/**
 * 063 hardening (planner review, T036 / T062 / T063): what an e-invoice prints is what was signed, fixed at issue - the lines, the tax by rate and (for a citizen) the
 * buyer come from the document's own `print` snapshot; a Phase 1 invoice or credit note (switch off, emergency, before onboarding) keeps the seller and the basic QR
 * it was issued with.
 */
describe('clinic e-invoicing: the print snapshot and the Phase 1 QR (063 hardening)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);
  let seq = 0;

  const issue = async (patient: Record<string, unknown> = {}, items: Record<string, unknown>[] = [{ description: 'Filling', unit_price: 100 }]) => {
    seq += 1;
    const created = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-PS-${seq}`, first_name: 'Print', last_name: `P${seq}`, phone: `+96650009${String(seq).padStart(4, '0')}`, nationality: 'EG', ...patient },
    });
    const draft = await api('post', ctx.accountant.token, 'invoices', { patient_id: created.id, items });
    const issued = await api('post', ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(issued.status).toBe(200);
    return draft.body.data.id as string;
  };
  const detail = async (id: string) => (await api('get', ctx.ownerToken, `invoices/${id}`)).body.data;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  describe('Phase 1: settings entered, switch off', () => {
    it('an invoice keeps its seller and a basic QR (tags 1-5) of its own totals; a credit note gets its own; a later settings change moves neither', async () => {
      await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
      const id = await issue({}, [{ description: 'Filling', unit_price: 100 }]);
      const first = await detail(id);
      expect(first.einvoice.mode).toBe('phase1');
      expect(first.einvoice.documents).toEqual([]);
      expect(first.einvoice.phase1.seller).toMatchObject({ name: TAX.legal_name, vat_number: TAX.vat_number, address: { city: 'Riyadh' } });
      const tags = decodeTlv(first.einvoice.phase1.qr);
      expect([...tags.keys()]).toEqual([1, 2, 3, 4, 5]);
      expect(tags.get(1)!.toString('utf8')).toBe(TAX.legal_name);
      expect(tags.get(2)!.toString('utf8')).toBe(TAX.vat_number);
      // the QR's time is the printed invoice's own instant, in Saudi time (research R11)
      expect(tags.get(3)!.toString('utf8')).toBe(ksaStamp(new Date(first.issued_at)).timestamp);
      expect(tags.get(4)!.toString('utf8')).toBe('115.00');
      expect(tags.get(5)!.toString('utf8')).toBe('15.00');

      await api('put', ctx.ownerToken, 'einvoicing/settings', { legal_name: 'عيادة جديدة', vat_number: '300000000000003' });
      const credit = await api('post', ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'Price correction', patient_amount: '50.00' });
      expect(credit.status).toBe(201);
      const after = await detail(id);
      expect(after.einvoice.phase1.seller.name).toBe(TAX.legal_name);
      expect(after.einvoice.phase1.qr).toBe(first.einvoice.phase1.qr);
      const note = after.credit_notes.find((n: { id: string }) => n.id === credit.body.data.id);
      expect(note.einvoice_phase1.seller).toMatchObject({ name: 'عيادة جديدة', vat_number: '300000000000003' });
      const noteTags = decodeTlv(note.einvoice_phase1.qr);
      expect(noteTags.get(2)!.toString('utf8')).toBe('300000000000003');
      expect(noteTags.get(3)!.toString('utf8')).toBe(ksaStamp(new Date(note.created_at)).timestamp);
      const gross = Number(note.patient_amount) + Number(note.insurer_amount);
      expect(noteTags.get(4)!.toString('utf8')).toBe(gross.toFixed(2));
      expect(noteTags.get(5)!.toString('utf8')).toBe((Number(note.patient_tax) + Number(note.insurer_tax)).toFixed(2));
      await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    });

    it('a clinic that never entered its tax details has no Phase 1 snapshot at all', async () => {
      await prisma.eInvoiceSettings.deleteMany({ where: { organization_id: ctx.organizationId } });
      const id = await issue();
      const view = await detail(id);
      expect(view.einvoice).toMatchObject({ mode: 'none', documents: [], phase1: null });
      await api('put', ctx.ownerToken, 'einvoicing/settings', TAX);
    });
  });

  describe('Phase 2: onboarded and switched on', () => {
    beforeAll(async () => {
      await onboard(app, ctx);
    });

    it('prints the document: every line with its VAT rate and amount, the taxable amount and VAT per rate, and totals that add up to the signed XML', async () => {
      const id = await issue({}, [
        { description: 'Filling', unit_price: 100 },
        { description: 'Crown', unit_price: 250.5 },
      ]);
      const view = await detail(id);
      const document = view.einvoice.documents[0];
      const print = document.print;
      expect(print.lines).toHaveLength(2);
      for (const line of print.lines) {
        expect(line.vat_rate).toBe('15.00');
        expect((Number(line.taxable) + Number(line.vat_amount)).toFixed(2)).toBe(line.total);
      }
      expect(print.subtotals).toEqual([{ category: 'S', rate: '15.00', taxable: '350.50', vat: '52.58', exemption: null }]);
      expect(print.totals).toEqual({ taxable: '350.50', vat: '52.58', total: '403.08' });
      expect(print.lines.reduce((sum: number, l: { total: string }) => sum + Number(l.total), 0).toFixed(2)).toBe(print.totals.total);
      expect(print.buyer).toBeNull();
      // what is printed is what the signed XML carries
      const stored = await prisma.eInvoiceDocument.findUniqueOrThrow({ where: { id: document.id } });
      expect(stored.xml).toContain(`<cbc:TaxInclusiveAmount currencyID="SAR">${print.totals.total}</cbc:TaxInclusiveAmount>`);
      expect(stored.xml).toContain(`<cbc:TaxExclusiveAmount currencyID="SAR">${print.totals.taxable}</cbc:TaxExclusiveAmount>`);
    });

    it('a citizen: category Z at 0 %, the exemption reason, and the buyer name and national ID', async () => {
      const id = await issue({ nationality: 'SA', national_id: '1234567890', national_id_type: 'national_id', first_name_ar: 'سارة', last_name_ar: 'علي' });
      const print = (await detail(id)).einvoice.documents[0].print;
      expect(print.subtotals[0]).toMatchObject({ category: 'Z', rate: '0.00', vat: '0.00', exemption: CITIZEN_EXEMPTION.text });
      expect(print.buyer).toEqual({ name: 'سارة علي', national_id: '1234567890' });
      expect(print.lines[0]).toMatchObject({ vat_rate: '0.00', vat_amount: '0.00' });
    });

    it('a credit note prints its own document: the reason as its line and the tax of the note', async () => {
      const id = await issue();
      const credit = await api('post', ctx.accountant.token, `invoices/${id}/credit-notes`, { reason: 'Price correction', patient_amount: '50.00' });
      expect(credit.status).toBe(201);
      const document = (await detail(id)).einvoice.documents.find((d: { credit_note_id: string | null }) => d.credit_note_id === credit.body.data.id);
      expect(document.print.lines).toHaveLength(1);
      expect(document.print.lines[0].name).toBe('Price correction');
      expect(document.print.totals.total).toBe('50.00');
    });

    it('the emergency switch issues Phase 1 once the certificate is no longer valid: no document, the seller and the basic QR on the invoice', async () => {
      // The switch only matters when the gate would block (an expired or revoked certificate); with a valid one the clinic keeps signing.
      const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'onboarded' } });
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
      try {
        expect((await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: true, reason: 'Certificate renewal pending' })).status).toBe(200);
        const id = await issue();
        const view = await detail(id);
        expect(view.einvoice.mode).toBe('phase1');
        expect(view.einvoice.documents).toEqual([]);
        expect(view.einvoice.phase1.seller.vat_number).toBe(TAX.vat_number);
        expect([...decodeTlv(view.einvoice.phase1.qr).keys()]).toEqual([1, 2, 3, 4, 5]);
      } finally {
        await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: false, reason: 'Renewed' });
        await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: unit.certificate_expires_at } });
      }
    });
  });
});
