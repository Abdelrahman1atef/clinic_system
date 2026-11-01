import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { canTransition, INVOICE_TRANSITIONS } from '../../src/modules/invoice/invoice.constants';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 022 US2 (data-model §State machine): every user-driven transition of an invoice and every refusal. The money-driven
 * ones (payment, refund, credit, overdue) are `statusOf()` in `shared/billing-math.ts`, covered by the math fixture.
 */
describe('billing: invoice state machine', () => {
  let ctx: CycleContext;
  const STATUSES = ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'] as const;
  const act = (id: string, action: 'issue' | 'cancel' | 'refresh') =>
    request(app).post(`/api/v1/invoices/${id}/${action}`).set(bearer(ctx.accountant.token)).send(action === 'cancel' ? { reason: 'State test' } : {});

  /** An invoice forced into `status` (money-driven statuses are written straight to the database). */
  const invoiceIn = async (status: (typeof STATUSES)[number], withPayment = false) => {
    const created = await request(app).post('/api/v1/invoices').set(bearer(ctx.accountant.token)).send({ patient_id: ctx.patientId, items: [{ description: 'Line', unit_price: 100 }] });
    const id = created.body.data.id as string;
    if (status !== 'draft') await prisma.invoice.update({ where: { id }, data: { status, invoice_number: `INV-TEST-${id.slice(0, 8)}` } });
    if (withPayment) {
      await prisma.payment.create({
        data: { organization_id: ctx.organizationId, invoice_id: id, patient_id: ctx.patientId, payment_number: `PAY-S-${id.slice(0, 8)}`, amount: 10, payment_method: 'cash', payment_date: new Date(), received_by: ctx.userId },
      });
    }
    return id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('keeps the transition table of the data model', () => {
    // Audit FIN-14 (owner decision D2): only a draft is cancelled; an issued invoice is corrected with a credit note.
    expect(INVOICE_TRANSITIONS).toEqual({ issue: ['draft'], cancel: ['draft'] });
    for (const status of STATUSES) {
      expect(canTransition('issue', status)).toBe(status === 'draft');
      expect(canTransition('cancel', status)).toBe(status === 'draft');
    }
  });

  describe('issue', () => {
    it('draft -> issued', async () => {
      const res = await act(await invoiceIn('draft'), 'issue');
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('issued');
    });

    it.each(STATUSES.filter((s) => s !== 'draft'))('refuses %s with 409', async (status) => {
      const res = await act(await invoiceIn(status), 'issue');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.invalid_transition'));
    });
  });

  describe('cancel', () => {
    it('draft -> cancelled', async () => {
      const res = await act(await invoiceIn('draft'), 'cancel');
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('cancelled');
    });

    it.each(['issued', 'partially_paid', 'paid', 'overdue', 'refunded'] as const)('refuses an %s invoice with 409 - it is corrected with a credit note (FIN-14)', async (status) => {
      const res = await act(await invoiceIn(status), 'cancel');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.issued_not_cancellable'));
    });

    it('refuses an already cancelled invoice with 409', async () => {
      const res = await act(await invoiceIn('cancelled'), 'cancel');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.invalid_transition'));
    });

    it('refuses a draft that has payments (has_payments); an issued one that has payments is not cancellable at all', async () => {
      const draft = await act(await invoiceIn('draft', true), 'cancel');
      expect(draft.status).toBe(409);
      expect(draft.body.message).toBe(msg('invoice.has_payments'));
      for (const status of ['issued', 'partially_paid', 'paid'] as const) {
        const res = await act(await invoiceIn(status, true), 'cancel');
        expect([status, res.status, res.body.message]).toEqual([status, 409, msg('invoice.issued_not_cancellable')]);
      }
    });
  });

  describe('refresh', () => {
    it('is a draft action only', async () => {
      expect((await act(await invoiceIn('draft'), 'refresh')).status).toBe(200);
      for (const status of STATUSES.filter((s) => s !== 'draft')) {
        const res = await act(await invoiceIn(status), 'refresh');
        expect([status, res.status]).toEqual([status, 409]);
        expect(res.body.message).toBe(msg('billing.invoice_not_draft'));
      }
    });
  });

  it('answers 404 for an unknown invoice', async () => {
    const res = await act('00000000-0000-4000-8000-000000000000', 'issue');
    expect(res.status).toBe(404);
  });
});
