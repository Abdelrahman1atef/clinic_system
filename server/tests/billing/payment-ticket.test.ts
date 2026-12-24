import request from 'supertest';
import { Prisma } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Ticket {
  kind: 'payment' | 'refund';
  organization: { name: string; tax_id: string | null; license_number: string | null };
  currency: string;
  visit: { ticket_number: number | null; room: string | null };
  doctor: { id: string; name: string; license_number: string | null } | null;
  patient: { name: string; patient_number: string };
  payment: { payment_number: string; method: string; amount: string; reference_number: string | null; collected_date: string; collected_time: string; back_dated: boolean };
  received_by: { id: string; name: string };
  invoice: { id: string; invoice_number: string | null; check_in: boolean };
  breakdown: {
    total: string;
    discount: { type: string; value: string } | null;
    file_discount: { pct: string } | null;
    insurer: { amount: string } | null;
    patient_share: string;
  };
  standing: { paid_so_far: string; remaining: string };
  qr: { text: string; test: boolean } | null;
}

/**
 * v1.63.12 (MVP §12 rule 46, §21 Billing 58-63): the data of the 80 mm collection ticket - the figures are the invoice's own stored ones, *Paid so far* and *Remaining*
 * are worked out from the rows up to the payment (a reprint never changes), a refund prints the same ticket, a reader limited to their own collections gets only theirs.
 */
describe('billing: the collection ticket of a payment (§12 rule 46)', () => {
  let ctx: CycleContext;
  let patientId: string;
  let invoiceId: string;
  let first: { id: string; payment_number: string };
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const ticket = async (token: string, paymentId: string): Promise<{ status: number; body: { data: Ticket } }> => (await get(token, `payments/${paymentId}/ticket`)) as never;
  const pay = async (token: string, invoice: string, amount: string, method = 'cash', reference?: string) => {
    const res = await post(token, `invoices/${invoice}/payments`, { amount, payment_method: method, ...(reference ? { reference_number: reference } : {}) });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; payment_number: string };
  };
  const billedVisitBy = async (token: string, patient: string, name: string, price: string) => {
    const visit = await startVisit(app, token, { patient_id: patient, chief_complaint: 'Pain' });
    expect((await post(token, `encounters/${visit.id}/procedures`, { name, unit_price: price })).status).toBe(201);
    const done = await post(token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const id = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  const billedVisit = async (patient: string, name: string, price: string) => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name, unit_price: price })).status).toBe(201);
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const id = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    seq += 1;
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-TKT-${seq}`, first_name: 'Tick', last_name: 'Patient', phone: '+966500009411' } })).id;
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { license_number: 'LIC-DR-7' } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '300000000000003', license_number: 'CL-LIC-9' } });
    invoiceId = await billedVisit(patientId, 'Filling', '100.00'); // 115.00 with VAT
    first = await pay(ctx.accountant.token, invoiceId, '50.00', 'card', 'REF-77');
  });
  afterAll(disconnectDb);

  it('carries the letterhead, the doctor with their licence, the patient, who took the money, the method and amount, and where the account stands', async () => {
    const res = await ticket(ctx.accountant.token, first.id);
    expect(res.status).toBe(200);
    const t = res.body.data;
    expect(t.kind).toBe('payment');
    expect(t.organization).toMatchObject({ tax_id: '300000000000003', license_number: 'CL-LIC-9' });
    expect(t.doctor).toMatchObject({ id: ctx.doctor.id, license_number: 'LIC-DR-7' });
    expect(t.patient).toMatchObject({ name: 'Tick Patient', patient_number: 'P-TKT-1' });
    expect(t.received_by.id).toBe(ctx.accountant.id);
    expect(t.payment).toMatchObject({ payment_number: first.payment_number, method: 'card', amount: '50.00', reference_number: 'REF-77', back_dated: false });
    expect(t.payment.collected_time).toMatch(/^\d{2}:\d{2}$/);
    expect(t.invoice).toMatchObject({ id: invoiceId, check_in: false });
    expect(t.breakdown).toMatchObject({ total: '115.00', patient_share: '115.00', discount: null, file_discount: null, insurer: null });
    expect(t.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
    // no e-invoicing on this clinic: no QR, and none invented
    expect(t.qr).toBeNull();
    // never the patient's phone, national ID or date of birth
    expect(JSON.stringify(res.body)).not.toMatch(/9665000094|national_id|date_of_birth|phone/);
  });

  it('a reprint is identical: later payments and a credit note do not change what the account stood at', async () => {
    const second = await pay(ctx.accountant.token, invoiceId, '30.00');
    const before = (await ticket(ctx.accountant.token, first.id)).body.data;
    expect(before.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
    const later = (await ticket(ctx.accountant.token, second.id)).body.data;
    expect(later.standing).toEqual({ paid_so_far: '80.00', remaining: '35.00' });
    // a refund of part of the first payment: the refund's own ticket reads net of it; the first one still reads as it did
    const refund = await post(ctx.accountant.token, `payments/${first.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
    expect(refund.status).toBe(201);
    const refundTicket = (await ticket(ctx.accountant.token, refund.body.data.id as string)).body.data;
    expect(refundTicket.kind).toBe('refund');
    expect(refundTicket.payment.amount).toBe('10.00');
    expect(refundTicket.standing).toEqual({ paid_so_far: '70.00', remaining: '45.00' });
    expect((await ticket(ctx.accountant.token, first.id)).body.data.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
  });

  it('shows the discount, the company discount and the insurer share each on their own line, and leaves a zero line out', async () => {
    const id = await billedVisit(patientId, 'Crown', '200.00');
    await prisma.invoice.update({ where: { id }, data: { discount_amount: '10.000', discount_type: 'fixed', file_type: 'discount', discount_pct: '5.00', insurer_total: '20.000' } });
    const paid = await pay(ctx.accountant.token, id, '20.00');
    const t = (await ticket(ctx.accountant.token, paid.id)).body.data;
    expect(t.breakdown.discount).toEqual({ type: 'fixed', value: '10.00' });
    expect(t.breakdown.file_discount).toMatchObject({ pct: '5.00' });
    expect(t.breakdown.insurer).toMatchObject({ amount: '20.00' });
  });

  it('shows the QR of the invoice when it has one (a Phase 1 invoice keeps its basic QR on itself)', async () => {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { einvoice_mode: 'phase1', einvoice_qr: 'QRTEXT-PHASE1', einvoice_seller: { name: 'Clinic', vat_number: '300000000000003' } },
    });
    const t = (await ticket(ctx.accountant.token, first.id)).body.data;
    expect(t.qr).toEqual({ text: 'QRTEXT-PHASE1', test: false });
  });

  // #446 (Owner's decision, 2026-12-22): the ticket follows the payment read and the branch, not the collector. A reader with
  // Payments Read reprints the slip of a payment a colleague took; `self` narrows the work lists (rule 37), not this document.
  it('a reader with Payments Read who did not collect the payment gets the ticket, with the QR an invoice PDF would give them and nothing more', async () => {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { einvoice_mode: 'phase1', einvoice_qr: 'QRTEXT-PHASE1', einvoice_seller: { name: 'Clinic', vat_number: '300000000000003' } },
    });
    const mine = await pay(ctx.receptionist.token, invoiceId, '5.00'); // she collected this one
    expect((await ticket(ctx.receptionist.token, mine.id)).status).toBe(200);
    const theirs = await ticket(ctx.receptionist.token, first.id); // the accountant collected this one
    expect(theirs.status).toBe(200);
    expect(theirs.body.data.qr).toEqual({ text: 'QRTEXT-PHASE1', test: false });
    expect((await ticket(ctx.accountant.token, mine.id)).status).toBe(200);
    // the ticket's own fields and nothing else: no patient contact data, nothing the invoice screen does not already show
    expect(Object.keys(theirs.body.data).sort()).toEqual(
      ['breakdown', 'currency', 'doctor', 'invoice', 'kind', 'organization', 'patient', 'payment', 'qr', 'received_by', 'standing', 'visit'].sort()
    );
    expect(JSON.stringify(theirs.body)).not.toMatch(/9665000094|national_id|date_of_birth|phone/);
  });

  // #446: the newly eligible reader - one with Payments Read who did NOT collect the payment - gets the same QR the invoice PDF
  // draws, and none where the PDF draws none. The PDF builds its `phase1` from `einvoice_seller && einvoice_qr`
  // (`invoice.service` `detailOf`), so a Phase 1 invoice carrying a QR but no seller row prints no QR; the ticket must agree.
  // This fails on the old fallback, which tested `einvoice_qr` alone.
  it('gives a reader who did not collect the payment no QR where the invoice PDF draws none, and the QR where it does', async () => {
    // the accountant collected `first`; the receptionist did not, and holds Payments Read in this branch
    await prisma.invoice.update({ where: { id: invoiceId }, data: { einvoice_mode: 'phase1', einvoice_qr: 'QRTEXT-PHASE1', einvoice_seller: Prisma.DbNull } });
    const noSeller = await ticket(ctx.receptionist.token, first.id);
    expect(noSeller.status).toBe(200);
    expect(noSeller.body.data.qr).toBeNull();
    // with the seller row the invoice's own print draws it, and so does the ticket
    await prisma.invoice.update({ where: { id: invoiceId }, data: { einvoice_seller: { name: 'Clinic', vat_number: '300000000000003' } } });
    expect((await ticket(ctx.receptionist.token, first.id)).body.data.qr).toEqual({ text: 'QRTEXT-PHASE1', test: false });
  });

  // The Owner's rule (24 Dec): a reader may print the ticket if they collected the payment, OR they can read the invoice at all, OR
  // their Payments Read is `all`. Wider than master for one case - a summary invoice reader who is not the collector - and that
  // widening is deliberate. The four directions below cover it.
  it('a summary invoice reader who collected the payment gets the ticket', async () => {
    const mine = await pay(ctx.doctor.token, invoiceId, '5.00');
    expect((await ticket(ctx.doctor.token, mine.id)).status).toBe(200);
  });

  it('a summary invoice reader who did not collect the payment gets the ticket - the widening the owner decided', async () => {
    // an invoice of the second doctor's, paid by the accountant: the reader can read the invoice (summary), did not collect it, and
    // their payments read is `own` - master refused exactly this reader
    const otherInvoice = await billedVisitBy(ctx.otherDoctor.token, patientId, 'Sealant', '40.00');
    const paid = await pay(ctx.accountant.token, otherInvoice, '40.00');
    expect((await ticket(ctx.doctor.token, paid.id)).status).toBe(200);
  });

  it('a payments-only reader with no invoice read at all gets the ticket', async () => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Till only', slug: 'till-only' } });
    const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'payments', action: 'read' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: read.id, scope: 'all' } });
    const bcrypt = await import('bcryptjs');
    const { ADMIN_PASSWORD } = await import('../setup/auth');
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'till-only@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Till', last_name: 'Only', user_roles: { create: [{ role_id: role.id }] },
      },
    });
    const till = await loginAs(app, 'till-only@test.clinic');
    // payments read `all` is the third arm of the rule, so this reader is admitted even with no invoice read at all
    expect((await ticket(till, first.id)).status).toBe(200);
  });

  it('a reader with no payments read is refused at the route', async () => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Invoices only', slug: 'invoices-only' } });
    const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'read' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: read.id, scope: 'all' } });
    const bcrypt = await import('bcryptjs');
    const { ADMIN_PASSWORD } = await import('../setup/auth');
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'invoices-only@test.clinic', password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Invoices', last_name: 'Only', user_roles: { create: [{ role_id: role.id }] },
      },
    });
    const only = await loginAs(app, 'invoices-only@test.clinic');
    expect((await ticket(only, first.id)).status).toBe(403);
  });

  it('a payment in another organization is refused', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', slug: 'other-clinic-ticket' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'B1' } });
    // The rows below belong to the other organisation, so the people named on them have to belong to it too. Migration
    // 20261104200000_parent_tenant_guards refuses a child row whose parent is in another organisation, and `invoices.created_by` and
    // `payments.received_by` both point at `users`: with the seeded org's user on them this case never reached the request it is about,
    // it failed in the fixture with a PrismaClientKnownRequestError (SQLSTATE 23503, parent_tenant_mismatch).
    const otherUser = await prisma.user.create({
      data: {
        organization_id: other.id, branch_id: otherBranch.id, email: 'foreign.cashier@other.test',
        password_hash: 'no-login', first_name: 'Foreign', last_name: 'Cashier',
      },
    });
    const otherPatient = await prisma.patient.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, first_name: 'Foreign', last_name: 'Patient', patient_number: 'P-F-1', phone: '+966500009999' } as never,
    });
    const otherInvoice = await prisma.invoice.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, patient_id: otherPatient.id, created_by: otherUser.id, invoice_date: new Date(), status: 'draft', subtotal: 0, total: 0 } as never,
    });
    const foreign = await prisma.payment.create({
      data: {
        organization_id: other.id, invoice_id: otherInvoice.id, patient_id: otherPatient.id, payment_number: 'PAY-F-1',
        amount: '10.000', payment_method: 'cash', payment_date: new Date(), received_by: otherUser.id,
      },
    });

    // The refusal this case proves is the service's, never the database's. Two guards against it passing for the wrong reason: a
    // PrismaClientKnownRequestError is the tenant guard's refusal, so it must not appear here at all; and the answer must carry the key
    // the service throws. A payment in another organisation does not exist for this reader (tenant isolation), which is why the key is the
    // not-found one - the branch boundary is the refusal that answers 403 with `billing.payment_branch_forbidden`.
    type Refusal = { status: number; body: { message?: string } };
    let refused: Refusal;
    try {
      refused = (await ticket(ctx.accountant.token, foreign.id)) as unknown as Refusal;
    } catch (error) {
      expect(error).not.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      throw error;
    }
    expect(refused.status).toBe(404);
    // The envelope keeps the key as the localised `message` (`utils/response.ts`: `error` carries details, not a code), so this is the sentence
    // the service's own key renders - and a database error's sentence is not this one.
    expect(refused.body.message).toBe(msg('billing.payment_not_found'));
    expect(refused.body).not.toHaveProperty('name', 'PrismaClientKnownRequestError');
  });

  it('a payment on a branch outside the reader scope is refused', async () => {
    const branch2 = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SECOND' } });
    const elsewhere = await billedVisit(patientId, 'Sealant', '40.00');
    await prisma.invoice.update({ where: { id: elsewhere }, data: { branch_id: branch2.id } });
    const paid = await pay(ctx.accountant.token, elsewhere, '40.00');
    // the receptionist works in the first branch only, and the refusal names the boundary she crossed rather than claiming the
    // payment does not exist (#446)
    expect((await ticket(ctx.receptionist.token, paid.id)).status).toBe(403);
    // the branch is the reason: the reader who works in every branch still gets it
    expect((await ticket(ctx.accountant.token, paid.id)).status).toBe(200);
  });
});
