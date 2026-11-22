import request from 'supertest';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { apiOf, issueFor, onboard } from './fixtures';

/**
 * 063 hardening (review item g): a credit note follows its invoice. A note on an invoice without a signed document is Phase 1 and nothing can block it; a note on a
 * signed invoice is a signed document whatever the switch says, and needs the certificate (or the Owner's emergency switch).
 */
describe('clinic e-invoicing: the credit-note gate follows the invoice (063 hardening)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);
  let plain: { id: string };
  let signed: { id: string };

  const credit = (invoiceId: string, amount = '10.00') => api('post', ctx.accountant.token, `invoices/${invoiceId}/credit-notes`, { reason: 'Price correction', patient_amount: amount });
  const modeOfNote = async (noteId: string) => (await prisma.creditNote.findUniqueOrThrow({ where: { id: noteId } })).einvoice_mode;
  const documentsOfNote = (noteId: string) => prisma.eInvoiceDocument.count({ where: { credit_note_id: noteId } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    plain = await issueFor(app, ctx); // before any e-invoicing: no document
    await onboard(app, ctx);
    signed = await issueFor(app, ctx);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: plain.id } })).einvoice_mode).toBe('none');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: signed.id } })).einvoice_mode).toBe('phase2');
  });
  afterAll(disconnectDb);

  it('with the switch off, a note on a signed invoice is still a signed document', async () => {
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: false })).status).toBe(200);
    const note = await credit(signed.id);
    expect(note.status).toBe(201);
    expect(await modeOfNote(note.body.data.id)).toBe('phase2');
    expect(await documentsOfNote(note.body.data.id)).toBe(1);
    expect((await api('put', ctx.ownerToken, 'einvoicing/switch', { enabled: true })).status).toBe(200);
  });

  it('with the certificate expired and no emergency switch: a note on a signed invoice is refused with the ways forward, a note on an unsigned invoice is not', async () => {
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'onboarded' } });
    await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
    try {
      const refused = await credit(signed.id);
      expect(refused.status).toBe(409);
      expect(refused.body.error.fix).toEqual(['renew_certificate', 'emergency_switch']);
      const fine = await credit(plain.id);
      expect(fine.status).toBe(201);
      expect(await documentsOfNote(fine.body.data.id)).toBe(0);
      expect(['none', 'phase1']).toContain(await modeOfNote(fine.body.data.id));
    } finally {
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: unit.certificate_expires_at } });
    }
  });

  it('with the emergency switch on and the certificate expired: the note on a signed invoice goes out as Phase 1, with its own seller and QR', async () => {
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'onboarded' } });
    await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
    expect((await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: true, reason: 'Certificate renewal pending' })).status).toBe(200);
    try {
      const note = await credit(signed.id);
      expect(note.status).toBe(201);
      expect(await modeOfNote(note.body.data.id)).toBe('phase1');
      expect(await documentsOfNote(note.body.data.id)).toBe(0);
      const stored = await prisma.creditNote.findUniqueOrThrow({ where: { id: note.body.data.id } });
      expect(stored.einvoice_qr).toBeTruthy();
    } finally {
      await api('put', ctx.ownerToken, 'einvoicing/emergency', { on: false, reason: 'Renewed' });
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: unit.certificate_expires_at } });
    }
  });

  it('leaves the paid invoice unchanged when the certificate blocks a settlement and lets the same key retry (066)', async () => {
    const invoice = await issueFor(app, ctx);
    const current = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const payment = await api('post', ctx.accountant.token, `invoices/${invoice.id}/payments`, {
      amount: current.patient_balance.toString(), payment_method: 'cash',
    });
    expect(payment.status).toBe(201);
    const confirm = () => request(app).post(`/api/v1/invoices/${invoice.id}/settlements`)
      .set(bearer(ctx.accountant.token)).set('Idempotency-Key', 'cert-expired-settlement-066')
      .send({
        source: { kind: 'post_payment_discount', amount: '10.00', reason: 'Price correction' },
        disposition: { kind: 'refund', allocations: [{ payment_id: payment.body.data.id, amount: '10.00' }] },
      });
    const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'onboarded' } });
    await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
    try {
      expect((await confirm()).status).toBe(409);
      expect(await prisma.invoiceSettlement.count({ where: { invoice_id: invoice.id } })).toBe(0);
      expect(await prisma.creditNote.count({ where: { invoice_id: invoice.id } })).toBe(0);
      expect(await prisma.payment.count({ where: { invoice_id: invoice.id, kind: 'refund' } })).toBe(0);
    } finally {
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: unit.certificate_expires_at } });
    }
    const result = await confirm();
    expect(result.status).toBe(201);
    expect(await documentsOfNote(result.body.data.credit_note.id)).toBe(1);
  });
});
