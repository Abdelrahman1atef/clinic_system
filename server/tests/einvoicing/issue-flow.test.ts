import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { INITIAL_PIH, ksaStamp } from '../../src/shared/einvoicing';

/**
 * 063 US2 (MVP v1.63 §12 rule 43; spec FR-007..FR-016, FR-025, SC-006): every invoice and credit note of an onboarded clinic gets a signed document in
 * the same transaction as its issue; one gapless chain; a clinic without the feature behaves exactly as before; no issued invoice is cancelled.
 */
describe('clinic e-invoicing: the issue flow (063)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const TAX = {
    vat_number: '399999999900003', legal_name: 'عيادة الاختبار', legal_name_en: 'Test Clinic', address_building: '1234', address_street: 'King Fahd Road', address_district: 'Olaya',
    address_city: 'Riyadh', address_postal: '12345',
  };
  const api = (method: 'get' | 'post' | 'put', token: string, url: string, body?: Record<string, unknown>) => {
    const r = request(app)[method](`/api/v1/${url}`).set(bearer(token));
    return body ? r.send(body) : r;
  };
  const patient = (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-EIN-${seq}`, first_name: 'Ein', last_name: `P${seq}`, phone: `+9665000063${String(seq).padStart(2, '0')}`, nationality: 'EG', ...extra } });
  };
  const draft = async (patient_id: string, items: Record<string, unknown>[] = [{ description: 'Filling', unit_price: 100 }]) => {
    const res = await api('post', ctx.accountant.token, 'invoices', { patient_id, items });
    expect(res.status).toBe(201);
    return res.body.data as { id: string };
  };
  const issue = (id: string) => api('post', ctx.accountant.token, `invoices/${id}/issue`);
  const documentsOf = (invoice_id: string) => prisma.eInvoiceDocument.findMany({ where: { invoice_id }, orderBy: { icv: 'asc' } });
  const onboard = async () => {
    expect((await api('put', ctx.ownerToken, 'einvoicing/settings', TAX)).status).toBe(200);
    expect((await api('post', ctx.ownerToken, 'einvoicing/onboarding/start')).status).toBe(201);
    expect((await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-csid', { otp: '123456' })).status).toBe(200);
    expect((await api('post', ctx.ownerToken, 'einvoicing/onboarding/compliance-checks')).body.data.passed).toBe(true);
    expect((await api('post', ctx.ownerToken, 'einvoicing/onboarding/production-csid')).status).toBe(200);
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('a clinic that does not use the feature issues exactly as before: no document, no unit', async () => {
    const inv = await draft((await patient()).id);
    const res = await issue(inv.id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('issued');
    expect(await documentsOf(inv.id)).toHaveLength(0);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).einvoice_mode).toBe('none');
    // and the invoice answer carries no seller of its own: the seller lives on a document, so nothing extra is read on a view
    const view = await api('get', ctx.ownerToken, `invoices/${inv.id}`);
    expect(view.body.data.einvoice).toEqual({ mode: 'none', documents: [], phase1: null });
  });

  describe('onboarded and switched on', () => {
    beforeAll(async () => {
      await onboard();
      expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true })).status).toBe(200);
    });

    it('an invoice makes one pending simplified document on the first place of the chain, stamped phase2', async () => {
      const inv = await draft((await patient()).id);
      const res = await issue(inv.id);
      expect(res.status).toBe(200);
      const docs = await documentsOf(inv.id);
      expect(docs).toHaveLength(1);
      expect(docs[0]).toMatchObject({ kind: 'invoice', doc_type: 'simplified', buyer_kind: 'patient', status: 'pending', icv: 1n, pih: INITIAL_PIH });
      expect(String(docs[0].total)).toBe('115');
      expect(docs[0].xml).toContain(res.body.data.invoice_number);
      expect(docs[0].xml).toContain('>388<');
      expect(docs[0].qr.length).toBeGreaterThan(100);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).einvoice_mode).toBe('phase2');
      // the document carries the invoice's issue instant, never a value a request could set (FR-025)
      expect(docs[0].xml).toContain(`<cbc:IssueDate>${ksaStamp(docs[0].issued_at).date}</cbc:IssueDate><cbc:IssueTime>${ksaStamp(docs[0].issued_at).time}</cbc:IssueTime>`);
    });

    it('the next document takes the next place and names the previous hash', async () => {
      const first = await draft((await patient()).id);
      await issue(first.id);
      const second = await draft((await patient()).id);
      await issue(second.id);
      const a = (await documentsOf(first.id))[0];
      const b = (await documentsOf(second.id))[0];
      expect(b.icv).toBe(a.icv + 1n);
      expect(b.pih).toBe(a.hash);
    });

    it('a citizen is category Z with the healthcare exemption and the national ID; the patient pays no VAT', async () => {
      const p = await patient({ nationality: 'SA', national_id: '1234567890', national_id_type: 'national_id' });
      const inv = await draft(p.id);
      const res = await issue(inv.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ tax_amount: '0.00', total: '100.00' });
      const doc = (await documentsOf(inv.id))[0];
      expect(doc.xml).toContain('VATEX-SA-HEA');
      expect(doc.xml).toContain('>Z<');
      expect(doc.xml).toContain('1234567890');
    });

    it('a citizen without a national ID is refused before anything is written', async () => {
      const p = await patient({ nationality: 'SA' });
      const inv = await draft(p.id);
      const before = (await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } })).last_icv;
      const res = await issue(inv.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBeDefined();
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('draft');
      expect(await documentsOf(inv.id)).toHaveLength(0);
      expect((await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } })).last_icv).toBe(before);
    });

    it('a credit note makes a credit-note document that names the invoice and takes the next place', async () => {
      const inv = await draft((await patient()).id);
      const issued = await issue(inv.id);
      const credit = await api('post', ctx.accountant.token, `invoices/${inv.id}/credit-notes`, { reason: 'Price correction', patient_amount: '50.00' });
      expect(credit.status).toBe(201);
      const docs = await documentsOf(inv.id);
      expect(docs).toHaveLength(1);
      const note = await prisma.eInvoiceDocument.findFirstOrThrow({ where: { credit_note_id: credit.body.data.id } });
      expect(note.kind).toBe('credit_note');
      expect(note.icv).toBeGreaterThan(docs[0].icv);
      expect(note.xml).toContain('>381<');
      expect(note.xml).toContain(issued.body.data.invoice_number);
      expect(note.xml).toContain('Price correction');
      expect((await prisma.creditNote.findUniqueOrThrow({ where: { id: credit.body.data.id } })).einvoice_mode).toBe('phase2');
    });

    it('an issued invoice cannot be cancelled; a draft still can and reserves no place', async () => {
      const inv = await draft((await patient()).id);
      await issue(inv.id);
      const cancel = await api('post', ctx.accountant.token, `invoices/${inv.id}/cancel`, { reason: 'Mistake' });
      expect(cancel.status).toBe(409);
      const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
      const other = await draft((await patient()).id);
      expect((await api('post', ctx.accountant.token, `invoices/${other.id}/cancel`, { reason: 'Mistake' })).status).toBe(200);
      expect((await prisma.eInvoiceUnit.findUniqueOrThrow({ where: { id: unit.id } })).last_icv).toBe(unit.last_icv);
    });

    it('an expired certificate blocks issuing; the Owner emergency switch lets it out in Phase 1 form', async () => {
      const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId } });
      const original = unit.certificate_expires_at;
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
      try {
        const inv = await draft((await patient()).id);
        const blocked = await issue(inv.id);
        expect(blocked.status).toBe(409);
        expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('draft');

        expect((await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: true, reason: 'Certificate renewal pending' })).status).toBe(200);
        const out = await issue(inv.id);
        expect(out.status).toBe(200);
        expect(await documentsOf(inv.id)).toHaveLength(0);
        expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).einvoice_mode).toBe('phase1');
      } finally {
        await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: false, reason: 'Renewed' });
        await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: original } });
      }
    });
  });
});
