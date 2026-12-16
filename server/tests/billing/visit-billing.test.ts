import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Collector { id: string; name: string; employee_number: string | null; amount: string; method: string; count: number }
interface BillingInvoice {
  id: string; status: string; bill_as: string; source: string; supplementary: boolean; patient_balance: string; collected_by: Collector[] | null;
}
interface VisitBilling {
  encounter_status: string; can_bill_insurance: boolean; unbilled_count: number; bill_out_of_date: boolean;
  invoices: BillingInvoice[]; consultation: { state: string; invoice: { id: string } | null }; rows: Record<string, { invoice_id: string | null; via_plan: boolean }>;
}

/**
 * 052 (MVP v1.50 §12 rule 35 *Collected by*, rule 38; §20 notes; owner decisions D2a–b): `GET /encounters/:id/billing` maps each
 * service of a visit to the live invoice that bills it — its own line, a plan invoice of its planned item — or to none (a cancelled
 * invoice never counts); the consultation stays rule 35's answer (here the check-in invoice). Who recorded each invoice's patient
 * payments, net of what was refunded of them, reaches Payments Read holders only — the Receptionist (own scope reads a visit's
 * invoices whole), the Accountant, the Owner; a doctor gets `null` (the state only) and another doctor's visit is not found.
 * Invoice detail payments name their recorder (*Received by*).
 */
describe('billing: the visit\'s services and their collection (rule 35)', () => {
  let ctx: CycleContext;
  let data: { visitId: string; checkInId: string; visitInvoiceId: string; planInvoiceId: string; filling: string; crown: string; xray: string };

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const billingOf = (token: string, encounterId: string) => request(app).get(`/api/v1/encounters/${encounterId}/billing`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    // Exercise collection redaction explicitly; the default doctor role now has Payments Read (own).
    await prisma.rolePermission.deleteMany({ where: { role_id: ctx.roles.doctor, permission: { resource: 'payments', action: 'read' } } });
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.user.update({ where: { id: ctx.receptionist.id }, data: { employee_number: 'R-7' } });

    // The consultation is paid at reception (check-in invoice), the receptionist taking it.
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-VB-1', first_name: 'Collect', last_name: 'Patient', phone: '+966500005250' },
    });
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: '10:00' });
    const checkIn = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    const checkInId = checkIn.body.data.invoice.id as string;
    const issuedCheckIn = await post(ctx.receptionist.token, `invoices/${checkInId}/issue`);
    expect((await post(ctx.receptionist.token, `invoices/${checkInId}/payments`, { amount: issuedCheckIn.body.data.patient_balance, payment_method: 'cash' })).status).toBe(201);

    // A crown planned, accepted and invoiced through the plan.
    const serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Collect crown', duration: 30, default_price: 300 } })).id;
    const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patient.id, title: 'Crown plan' });
    const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
    const item = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 300 });
    await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    const planInvoice = await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' });

    // The visit: a filling (sent, issued, paid by two people, part refunded), the planned crown, and an X-ray added later.
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const filling = (await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).body.data.id as string;
    const crown = (await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Crown seated', unit_price: '300.00', planned_procedure_id: item.body.data.id })).body.data.id as string;
    const sent = await post(ctx.doctor.token, `encounters/${visit.id}/bill`, { bill_as: 'coverage' });
    expect(sent.status).toBe(201);
    const visitInvoiceId = sent.body.data.invoice.id as string;
    expect((await post(ctx.receptionist.token, `invoices/${visitInvoiceId}/issue`)).status).toBe(200);
    const deskPayment = await post(ctx.receptionist.token, `invoices/${visitInvoiceId}/payments`, { amount: '60.00', payment_method: 'cash' });
    expect((await post(ctx.accountant.token, `invoices/${visitInvoiceId}/payments`, { amount: '55.00', payment_method: 'card' })).status).toBe(201);
    expect((await post(ctx.accountant.token, `payments/${deskPayment.body.data.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' })).status).toBe(201);
    const xray = (await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'X-ray', unit_price: '50.00' })).body.data.id as string;

    // A cancelled invoice that once named the X-ray bills nothing.
    const stale = await post(ctx.accountant.token, 'invoices', { patient_id: patient.id, items: [{ description: 'X-ray (old)', unit_price: 50 }] });
    await prisma.invoiceItem.update({ where: { id: stale.body.data.items[0].id }, data: { procedure_id: xray } });
    expect((await post(ctx.accountant.token, `invoices/${stale.body.data.id}/cancel`, { reason: 'Entered twice' })).status).toBe(200);

    data = { visitId: visit.id, checkInId, visitInvoiceId, planInvoiceId: planInvoice.body.data.id, filling, crown, xray };
  });
  afterAll(disconnectDb);

  it('documents a free follow-up only in a branch the receptionist can work in (065)', async () => {
    const branch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'VB-NORTH' } });
    const patient = await prisma.patient.create({ data: {
      branch_id: branch.id, patient_number: 'P-VB-NORTH', first_name: 'Branch', last_name: 'Follow-up', phone: '+966500005251',
    } });
    const visit = await prisma.encounter.create({ data: {
      organization_id: ctx.organizationId, branch_id: branch.id, patient_id: patient.id, provider_id: ctx.otherDoctor.id,
      created_by: ctx.userId, encounter_number: 'E-VB-NORTH', encounter_date: new Date(),
      status: 'completed', end_time: new Date(), visit_category: 'follow_up',
    } });
    const path = `encounters/${visit.id}/invoice`;
    expect((await post(ctx.receptionist.token, path)).status).toBe(404);
    expect(await prisma.invoice.count({ where: { encounter_id: visit.id } })).toBe(0);
    await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: ctx.receptionist.id, branch_id: branch.id } });
    const allowed = await post(ctx.receptionist.token, path);
    expect(allowed.status).toBe(201);
    expect(allowed.body.data).toMatchObject({ status: 'draft', total: '0.00', items: [{ line_kind: 'consultation', unit_price: '0.00' }] });
  });

  it('maps each service to the invoice that bills it: its own line, a plan invoice, or none (a cancelled one does not count)', async () => {
    const res = await billingOf(ctx.accountant.token, data.visitId);
    expect(res.status).toBe(200);
    const body = res.body.data as VisitBilling;
    // Rule 44 (paid-services lock) adds locked / locked_invoice / return_request to each row: the filling is on an issued invoice, so it is locked.
    expect(body.rows).toEqual({
      [data.filling]: {
        invoice_id: data.visitInvoiceId,
        via_plan: false,
        covered_by_agreement: false,
        locked: true,
        locked_invoice: { id: data.visitInvoiceId, invoice_number: expect.any(String) },
        return_request: null,
      },
      [data.crown]: { invoice_id: data.planInvoiceId, via_plan: true, covered_by_agreement: false, locked: false, locked_invoice: null, return_request: null },
      [data.xray]: { invoice_id: null, via_plan: false, covered_by_agreement: false, locked: false, locked_invoice: null, return_request: null },
    });
    expect(body).toMatchObject({ encounter_status: 'in_progress', unbilled_count: 1, bill_out_of_date: true, can_bill_insurance: false });
    expect(body.invoices.map((i) => [i.id, i.source, i.supplementary])).toEqual([
      [data.checkInId, 'check_in', false],
      [data.visitInvoiceId, 'visit', false],
      [data.planInvoiceId, 'plan', false],
    ]);
    // Rule 35: the consultation is on the check-in invoice.
    expect(body.consultation).toMatchObject({ state: 'check_in_invoice', invoice: { id: data.checkInId } });
  });

  it('names who collected, net of refunds, for the Accountant, the Owner and the Receptionist (her own scope reads a visit whole)', async () => {
    for (const token of [ctx.accountant.token, ctx.ownerToken, ctx.receptionist.token]) {
      const body = (await billingOf(token, data.visitId)).body.data as VisitBilling;
      const visitInvoice = body.invoices.find((i) => i.id === data.visitInvoiceId);
      expect(visitInvoice?.collected_by).toEqual([
        expect.objectContaining({ id: ctx.receptionist.id, employee_number: 'R-7', amount: '50.00', method: 'cash', count: 1 }),
        expect.objectContaining({ id: ctx.accountant.id, amount: '55.00', method: 'card', count: 1 }),
      ]);
      expect(body.invoices.find((i) => i.id === data.checkInId)?.collected_by).toEqual([expect.objectContaining({ id: ctx.receptionist.id, amount: '230.00' })]);
      // A plan invoice still a draft: nobody collected anything yet.
      expect(body.invoices.find((i) => i.id === data.planInvoiceId)?.collected_by).toEqual([]);
    }
  });

  it('shows the assigned doctor collector identities for the visit and check-in invoices only', async () => {
    const own = await billingOf(ctx.doctor.token, data.visitId);
    expect(own.status).toBe(200);
    const body = own.body.data as VisitBilling;
    expect(body.invoices.find((i) => i.id === data.checkInId)?.collected_by).toEqual([
      { id: ctx.receptionist.id, name: 'receptionist User', name_ar: null, employee_number: 'R-7' },
    ]);
    expect(body.invoices.find((i) => i.id === data.visitInvoiceId)?.collected_by?.map((c) => c.id))
      .toEqual([ctx.receptionist.id, ctx.accountant.id]);
    expect(body.invoices.find((i) => i.id === data.visitInvoiceId)?.collected_by?.[0]).not.toHaveProperty('amount');
    expect(body.invoices.find((i) => i.id === data.planInvoiceId)?.collected_by).toBeNull();
    expect(body.invoices.find((i) => i.id === data.visitInvoiceId)?.status).toBe('partially_paid');
    expect((await billingOf(ctx.otherDoctor.token, data.visitId)).status).toBe(404);
    const assistant = await createUserWithRoles(app, ctx, ['assistant']);
    expect((await billingOf(assistant.token, data.visitId)).status).toBe(403);
    expect((await request(app).get(`/api/v1/encounters/${data.visitId}/billing`)).status).toBe(401);
  });

  it('the amount needs Payments Read and not the role: the same doctor sees it once the permission is granted (#54)', async () => {
    // Owner decision 2026-12-16 (#54): "لو معاه ال permission ماشى غير كدا لا" - a doctor sees who collected on their own visit,
    // and the amount only when the permission is held. The test above is the identity half; this is the amount half, and it
    // changes nothing about the visit - only the grant on the role the doctor already holds.
    const before = (await billingOf(ctx.doctor.token, data.visitId)).body.data as VisitBilling;
    const stripped = before.invoices.find((i) => i.id === data.visitInvoiceId)?.collected_by ?? [];
    expect(stripped.map((c) => c.id)).toEqual([ctx.receptionist.id, ctx.accountant.id]);
    // The payload is exactly the four identity fields: no amount, no method, no count, no last payment time.
    for (const collector of stripped) expect(Object.keys(collector).sort()).toEqual(['employee_number', 'id', 'name', 'name_ar']);

    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'payments', action: 'read' } });
    await prisma.rolePermission.create({
      data: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'own' },
    });
    try {
      const after = (await billingOf(ctx.doctor.token, data.visitId)).body.data as VisitBilling;
      const holders = after.invoices.find((i) => i.id === data.visitInvoiceId)?.collected_by ?? [];
      expect(holders.map((c) => c.id)).toEqual([ctx.receptionist.id, ctx.accountant.id]);
      for (const collector of holders) expect(collector).toMatchObject({ amount: expect.any(String), method: expect.any(String), count: expect.any(Number) });
      expect(holders.find((c) => c.id === ctx.receptionist.id)?.amount).toBe('50.00');
    } finally {
      await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } } });
    }
  });

  it('invoice detail payments carry who received them (*Received by*); a doctor\'s summary has none', async () => {
    const detail = await request(app).get(`/api/v1/invoices/${data.visitInvoiceId}`).set(bearer(ctx.accountant.token));
    const payments = detail.body.data.payments as { kind: string; received_by: string; received_by_user: { id: string; name: string; employee_number: string | null } }[];
    expect(payments.find((p) => p.kind === 'payment' && p.received_by === ctx.receptionist.id)?.received_by_user).toEqual({
      id: ctx.receptionist.id, name: 'receptionist User', name_ar: null, employee_number: 'R-7',
    });
    expect(payments.find((p) => p.kind === 'refund')?.received_by_user).toMatchObject({ id: ctx.accountant.id });
    const doctor = await request(app).get(`/api/v1/invoices/${data.visitInvoiceId}`).set(bearer(ctx.doctor.token));
    expect(doctor.body.data.payments).toEqual([]);
  });

  it('*Send insurance bill* applies only with an insurance coverage in force on the visit day (not expired)', async () => {
    const company = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Collect Insurance' } });
    const visitFor = async (cardExpiry: Date, n: number) => {
      const patient = await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-VB-I${n}`, first_name: 'Insured', last_name: `${n}`, phone: `+96650000526${n}`, national_id: `230000000${n}`, national_id_type: 'iqama' },
      });
      await prisma.patientCoverage.create({
        data: { patient_id: patient.id, file_type: 'insurance', insurance_company_id: company.id, card_expiry: cardExpiry, copay_pct: 20, is_current: true, valid_from: new Date(Date.UTC(2020, 0, 1)), recorded_by: ctx.userId },
      });
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, startTime: `1${n}:00` });
      return (await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' })).id;
    };
    const valid = await visitFor(new Date(Date.UTC(2030, 0, 1)), 1);
    const expired = await visitFor(new Date(Date.UTC(2021, 0, 1)), 2);
    expect(((await billingOf(ctx.doctor.token, valid)).body.data as VisitBilling)).toMatchObject({ can_bill_insurance: true, unbilled_count: 0, bill_out_of_date: false, invoices: [] });
    expect(((await billingOf(ctx.doctor.token, expired)).body.data as VisitBilling).can_bill_insurance).toBe(false);
  });
});
