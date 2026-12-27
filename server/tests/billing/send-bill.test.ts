import request from 'supertest';
import { randomUUID } from 'node:crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { bearer, createUserWithRoles, staffOf } from '../setup/auth';
import { expectNoAudit, startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { parseDate } from '../../src/shared/time';
import { createAppointment, seedCycleContext, startVisit, today, type CycleContext, type CycleUser } from '../cycle/fixtures';

interface Line { line_kind: string; description: string; unit_price: string; procedure_id: string | null }
interface InvoiceBody {
  id: string; status: string; bill_as: string; file_type: string; insurance_company: { id: string } | null; discount_pct: number | null; coverage_expired: boolean;
  discount_amount: string; patient_total: string; insurer_total: string; cancellation_reason: string | null; items: Line[]; warnings: string[]; payments: unknown[];
}
interface Sent { invoice: InvoiceBody; created: boolean; supplementary: boolean; unchanged: boolean; cancelled: boolean; warnings: string[] }

/**
 * 052 (MVP v1.50 §12 rules 13, 16, 27, 29, 30, 38; §9 rule 28; §20 *Invoices Send*; owner decisions 2026-10-28 D3a): *Send insurance
 * bill* / *Send cash bill* — the doctor prepares an open visit's draft for the desk; the visit and its appointment stay open. Proves
 * rule 13 (the draft is also made by a send, refreshed — not duplicated — by a resend and by *Close visit*), rule 16 (the route:
 * `cash` bills an insured patient as cash, `coverage` applies the card — an expired one as cash with the warning — and the route
 * survives the close), rule 27 (nothing billable → 409 naming the would-be reason, nothing stored; an emptied draft is withdrawn),
 * rule 29 (the consultation paid at check-in is never on the sent bill), rule 30 (the desk's invoice discount and hand-added lines
 * survive a resend), the scope (a), branch and organisation refusals, races and the audit entry.
 */
describe('billing: send the bill while the visit is open (rule 38)', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let companyId: string;
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const send = (token: string, encounterId: string, bill_as: unknown = 'coverage') => post(token, `encounters/${encounterId}/bill`, { bill_as });
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  const newPatient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-SB-${seq}`, first_name: 'Send', last_name: `Patient${seq}`, phone: `+9665000522${String(seq).padStart(2, '0')}` },
      })
    ).id;
  };

  /** An open visit of a checked-in appointment of today, with the given services recorded through the API. */
  const openVisit = async (o: { provider?: CycleUser; patientId?: string; category?: 'new_consultation' | 'follow_up'; procedures?: Record<string, unknown>[] } = {}) => {
    const provider = o.provider ?? ctx.doctor;
    const patientId = o.patientId ?? (await newPatient());
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, providerId: provider.id, startTime: nextStart() });
    const visit = await startVisit(app, provider.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    if (o.category) await prisma.encounter.update({ where: { id: visit.id }, data: { visit_category: o.category } });
    const procedureIds: string[] = [];
    for (const p of o.procedures ?? []) {
      const res = await post(provider.token, `encounters/${visit.id}/procedures`, p);
      expect(res.status).toBe(201);
      procedureIds.push(res.body.data.id);
    }
    return { id: visit.id, patientId, appointmentId: apt.id, procedureIds };
  };

  const insure = async (patientId: string, cardExpiry = new Date(Date.UTC(2030, 0, 1))) => {
    await prisma.patient.update({ where: { id: patientId }, data: { national_id: `21000${String(seq).padStart(5, '0')}`, national_id_type: 'iqama' } });
    await prisma.patientCoverage.create({
      data: {
        patient_id: patientId, file_type: 'insurance', insurance_company_id: companyId, card_expiry: cardExpiry, copay_pct: 20, is_current: true,
        valid_from: new Date(Date.UTC(2020, 0, 1)), recorded_by: ctx.userId,
      },
    });
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    // The fixture doctor: 200 for a new consultation, follow-ups free; the other doctor has no fee of their own (clinic defaults 0).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Send Insurance' } })).id;
  });
  afterAll(disconnectDb);

  describe('a first send', () => {
    it('201: a draft with the consultation and the services; the visit and its appointment stay open; one audit entry', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const started = new Date();
      const res = await send(ctx.doctor.token, v.id, 'coverage');
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.bill_sent'));
      const sent = res.body.data as Sent;
      expect(sent).toMatchObject({ created: true, supplementary: false, unchanged: false, cancelled: false, warnings: [] });
      expect(sent.invoice).toMatchObject({ status: 'draft', bill_as: 'coverage', file_type: 'cash' });
      expect(sent.invoice.items.map((i) => [i.line_kind, i.unit_price])).toEqual([['consultation', '200.00'], ['procedure', '100.00']]);
      // A doctor reads invoices in the summary scope: totals, never the money that moved.
      expect(sent.invoice.payments).toEqual([]);

      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).status).toBe('in_progress');
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: v.appointmentId } })).status).toBe('in_progress');
      // No rule-27 reason is stored before *Close visit*.
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).no_charge_reason).toBeNull();

      const entry = await waitForAudit({ entity_type: 'invoice', entity_id: sent.invoice.id, action: 'create' });
      expect(entry.user_id).toBe(ctx.doctor.id);
      expect(entry.changes).toMatchObject({ status: { after: 'draft' }, encounter_id: { after: v.id }, bill_as: { after: 'coverage' } });
      expect(await expectNoAudit({ entity_type: 'encounter', entity_id: v.id, action: 'update', created_at: { gte: started } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { entity_type: 'invoice', entity_id: sent.invoice.id } })).toBe(1);
    });

    it('*Send cash bill* for an insured patient: billed as cash — no insurer, no copay, no file discount (rule 16)', async () => {
      const patientId = await newPatient();
      await insure(patientId);
      const insured = await openVisit({ patientId, procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const cash = (await send(ctx.doctor.token, insured.id, 'cash')).body.data as Sent;
      expect(cash.invoice).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurance_company: null, discount_pct: null, insurer_total: '0.00', patient_total: '345.00' });

      const other = await newPatient();
      await insure(other);
      const viaCard = await openVisit({ patientId: other, procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const coverage = (await send(ctx.doctor.token, viaCard.id, 'coverage')).body.data as Sent;
      expect(coverage.invoice).toMatchObject({ bill_as: 'coverage', file_type: 'insurance', insurance_company: { id: companyId }, patient_total: '69.00', insurer_total: '276.00' });
    });

    it('*Send insurance bill* with a card expired on the visit day: billed as cash with the warning (rule 16, §21 Billing)', async () => {
      const patientId = await newPatient();
      await insure(patientId, new Date(Date.UTC(2021, 0, 1)));
      const v = await openVisit({ patientId, procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const sent = (await send(ctx.doctor.token, v.id, 'coverage')).body.data as Sent;
      expect(sent.invoice).toMatchObject({ bill_as: 'coverage', coverage_expired: true, insurer_total: '0.00' });
      expect(sent.invoice.warnings).toContain('billing.card_expired');
    });

    it('the consultation paid at check-in is never on the sent bill (rule 29); with nothing else 409 paid_at_check_in', async () => {
      const patientId = await newPatient();
      const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
      expect((await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`)).status).toBe(201);
      const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
      const nothing = await send(ctx.doctor.token, visit.id, 'coverage');
      expect(nothing.status).toBe(409);
      expect(nothing.body.message).toBe(msg('invoice.nothing_to_bill_reason.paid_at_check_in'));
      expect(nothing.body.error).toEqual({ code: 'nothing_to_bill', reason: 'paid_at_check_in' });

      expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Scaling', unit_price: '80.00' })).status).toBe(201);
      const sent = (await send(ctx.doctor.token, visit.id, 'coverage')).body.data as Sent;
      expect(sent.invoice.items.map((i) => i.line_kind)).toEqual(['procedure']);
    });

    it('a free follow-up sends a zero consultation draft while the visit stays open', async () => {
      const v = await openVisit({ category: 'follow_up' });
      const res = await send(ctx.doctor.token, v.id, 'coverage');
      expect(res.status).toBe(201);
      expect(res.body.data.invoice).toMatchObject({ status: 'draft', total: '0.00' });
      expect(await prisma.invoiceItem.findMany({ where: { invoice_id: res.body.data.invoice.id } })).toEqual([
        expect.objectContaining({ line_kind: 'consultation' }),
      ]);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).status).toBe('in_progress');
    });

    it('a no-fee new consultation with no services answers 409 and stores nothing', async () => {
      const v = await openVisit({ provider: ctx.otherDoctor, category: 'new_consultation' });
      const res = await send(ctx.otherDoctor.token, v.id, 'coverage');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.nothing_to_bill_reason.no_fee'));
      expect(res.body.error).toEqual({ code: 'nothing_to_bill', reason: 'no_fee' });
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
      expect((await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } })).no_charge_reason).toBeNull();
    });

    it('every service already on a plan invoice → 409 covered_by_plan', async () => {
      const serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Send plan service', duration: 30, default_price: 300 } })).id;
      const patientId = await newPatient();
      const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patientId, title: 'Crown plan' });
      const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
      const item = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 300 });
      await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
      expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
      expect((await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' })).status).toBe(201);

      const v = await openVisit({ provider: ctx.otherDoctor, patientId, category: 'new_consultation', procedures: [{ name: 'Crown seated', unit_price: '300.00', planned_procedure_id: item.body.data.id }] });
      const res = await send(ctx.otherDoctor.token, v.id, 'coverage');
      expect(res.status).toBe(409);
      expect(res.body.error).toEqual({ code: 'nothing_to_bill', reason: 'covered_by_plan' });
    });

    it('a consultation whose fee was never chosen, with nothing else: 409 setup_required (049), not "nothing to bill"', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: null } });
      try {
        const v = await openVisit({ provider: ctx.otherDoctor, category: 'new_consultation' });
        const res = await send(ctx.otherDoctor.token, v.id, 'coverage');
        expect(res.status).toBe(409);
        expect(res.body.error).toMatchObject({ code: 'setup_required', item: 'consultation_fees', provider_id: ctx.otherDoctor.id });
      } finally {
        await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 0 } });
      }
    });
  });

  describe('sending again', () => {
    it('rebuilds the draft: the new service joins, the desk\'s hand-added line and invoice discount stay (rules 13, 30)', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const first = (await send(ctx.doctor.token, v.id, 'coverage')).body.data as Sent;
      const id = first.invoice.id;
      expect((await post(ctx.accountant.token, `invoices/${id}/items`, { description: 'X-ray film', unit_price: 15 })).status).toBe(201);
      expect((await putFresh(app, `/api/v1/invoices/${id}`, ctx.ownerToken, { discount_type: 'fixed', discount_amount: 10 })).status).toBe(200);
      expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Polish', unit_price: '30.00' })).status).toBe(201);

      const again = await send(ctx.doctor.token, v.id, 'coverage');
      expect(again.status).toBe(200);
      expect(again.body.data).toMatchObject({ created: false, unchanged: false, cancelled: false, invoice: { id } });
      const invoice = await invoiceOf(id);
      expect(invoice.items.map((i) => i.description).sort()).toEqual(['Filling', 'New consultation', 'Polish', 'X-ray film']);
      expect(invoice.discount_amount).toBe('10.00');
      expect(await prisma.invoice.count({ where: { encounter_id: v.id, status: { not: 'cancelled' } } })).toBe(1);

      const update = await waitForAudit({ entity_type: 'invoice', entity_id: id, action: 'update', user_id: ctx.doctor.id });
      expect((update.changes as { items: { after: { description: string }[] } }).items.after.map((i) => i.description)).toContain('Polish');
    });

    it('switches the route of the draft: coverage → cash re-snapshots it', async () => {
      const patientId = await newPatient();
      await insure(patientId);
      const v = await openVisit({ patientId, procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const insured = (await send(ctx.doctor.token, v.id, 'coverage')).body.data as Sent;
      expect(insured.invoice.insurer_total).not.toBe('0.00');
      const cash = (await send(ctx.doctor.token, v.id, 'cash')).body.data as Sent;
      expect(cash.invoice).toMatchObject({ id: insured.invoice.id, bill_as: 'cash', file_type: 'cash', insurer_total: '0.00' });
    });

    it('withdraws a sent draft whose only service was cancelled (rule 27: invoice.nothing_to_bill)', async () => {
      const v = await openVisit({ provider: ctx.otherDoctor, category: 'new_consultation', procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const first = (await send(ctx.otherDoctor.token, v.id, 'coverage')).body.data as Sent;
      expect((await request(app).put(`/api/v1/procedures/${v.procedureIds[0]}`).set(bearer(ctx.otherDoctor.token)).send({ status: 'cancelled' })).status).toBe(200);
      const again = await send(ctx.otherDoctor.token, v.id, 'coverage');
      expect(again.status).toBe(200);
      expect(again.body.message).toBe(msg('messages.bill_withdrawn'));
      expect(again.body.data).toMatchObject({ cancelled: true, invoice: { id: first.invoice.id, status: 'cancelled', cancellation_reason: 'invoice.nothing_to_bill' } });
    });

    it('two sends at the same moment make one draft (the billing lock and the draft index)', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const calls = await Promise.all([send(ctx.doctor.token, v.id, 'cash'), send(ctx.doctor.token, v.id, 'cash'), send(ctx.doctor.token, v.id, 'cash')]);
      expect(calls.every((c) => c.status === 200 || c.status === 201)).toBe(true);
      expect(calls.filter((c) => c.status === 201)).toHaveLength(1);
      expect(new Set(calls.map((c) => c.body.data.invoice.id)).size).toBe(1);
      expect(await prisma.invoice.count({ where: { encounter_id: v.id, status: 'draft' } })).toBe(1);
    });

    it('*Close visit* refreshes the sent draft and keeps its route (rule 13, §9 rule 28)', async () => {
      const patientId = await newPatient();
      await insure(patientId);
      const v = await openVisit({ patientId, procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const sent = (await send(ctx.doctor.token, v.id, 'cash')).body.data as Sent;
      expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Polish', unit_price: '30.00' })).status).toBe(201);
      const closed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
      expect(closed.status).toBe(200);
      expect(closed.body.data.invoice_id).toBe(sent.invoice.id);
      const invoice = await invoiceOf(sent.invoice.id);
      expect(invoice).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurer_total: '0.00' });
      expect(invoice.items.map((i) => i.description)).toContain('Polish');
    });
  });

  describe('who may send, and which visits', () => {
    it('another doctor\'s visit is not found (404, never 403); Owner and Admin send any visit', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const foreign = await send(ctx.otherDoctor.token, v.id, 'coverage');
      expect(foreign.status).toBe(404);
      expect(foreign.body.message).toBe(msg('errors.encounter_not_found'));
      const admin = await createUserWithRoles(app, ctx, ['admin']);
      expect((await send(admin.token, v.id, 'coverage')).status).toBe(201);
      expect((await send(ctx.ownerToken, v.id, 'coverage')).status).toBe(200);
    });

    it('the Receptionist, the Assistant and the Accountant hold no Invoices Send (403); anonymous 401', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      for (const token of [ctx.receptionist.token, assistant.token, ctx.accountant.token]) expect((await send(token, v.id, 'coverage')).status).toBe(403);
      expect((await request(app).post(`/api/v1/encounters/${v.id}/bill`).send({ bill_as: 'coverage' })).status).toBe(401);
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
    });

    it('a visit of a branch the doctor does not work in, or of another organisation, is not found (047, tenancy)', async () => {
      const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } });
      const patientId = await newPatient();
      const northVisit = await prisma.encounter.create({
        data: {
          branch_id: north.id, patient_id: patientId, provider_id: ctx.doctor.id, created_by: ctx.doctor.id, encounter_number: 'ENC-SB-NORTH',
          encounter_date: parseDate(today()), chief_complaint: 'Pain', status: 'in_progress', visit_category: 'new_consultation',
        },
      });
      expect((await send(ctx.doctor.token, northVisit.id, 'coverage')).status).toBe(404);

      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Send Clinic', email: 'other-send@test.clinic', phone: '+966500005288' } });
      const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTS' } });
      const stranger = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-SB-OTHER', first_name: 'O', last_name: 'P', phone: '+966500005289' } });
      const strangerDoctor = await staffOf(other.id, branch.id); // C1-08: the other clinic's own doctor, not ours
      const foreignVisit = await prisma.encounter.create({
        data: { branch_id: branch.id, patient_id: stranger.id, provider_id: strangerDoctor, created_by: strangerDoctor, encounter_number: 'ENC-SB-OTHER', encounter_date: parseDate(today()), status: 'in_progress' },
      });
      expect((await send(ctx.ownerToken, foreignVisit.id, 'coverage')).status).toBe(404);
      expect((await send(ctx.ownerToken, randomUUID(), 'coverage')).status).toBe(404);
    });

    it('a closed visit is the desk\'s (409 invoice.visit_closed); a cancelled one and an inactive patient are refused (409)', async () => {
      const closed = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      expect((await post(ctx.doctor.token, `encounters/${closed.id}/complete`)).status).toBe(200);
      const late = await send(ctx.doctor.token, closed.id, 'coverage');
      expect(late.status).toBe(409);
      expect(late.body.message).toBe(msg('invoice.visit_closed'));

      const cancelled = await openVisit();
      expect((await post(ctx.doctor.token, `encounters/${cancelled.id}/cancel`, { reason: 'Patient left' })).status).toBe(200);
      const gone = await send(ctx.doctor.token, cancelled.id, 'coverage');
      expect(gone.status).toBe(409);
      expect(gone.body.message).toBe(msg('invoice.encounter_cancelled'));

      const inactive = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      await prisma.patient.update({ where: { id: inactive.patientId }, data: { status: 'inactive' } });
      const refused = await send(ctx.doctor.token, inactive.id, 'coverage');
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msg('errors.patient_inactive'));
    });

    it('validates the route: required, coverage or cash (422)', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      for (const bill_as of [undefined, null, 'insurance', 1]) {
        const res = await post(ctx.doctor.token, `encounters/${v.id}/bill`, bill_as === undefined ? {} : { bill_as });
        expect([JSON.stringify(bill_as), res.status]).toEqual([JSON.stringify(bill_as), 422]);
      }
      expect((await post(ctx.doctor.token, 'encounters/not-a-uuid/bill', { bill_as: 'cash' })).status).toBe(422);
    });

    it('a clinic without the billing module: no Invoices Send (403); its records stay readable', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      await prisma.tenantFeatureOverride.create({
        data: { organization_id: ctx.organizationId, key: 'core.billing', enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
      });
      await entitlementService.bust(ctx.organizationId);
      try {
        expect((await send(ctx.doctor.token, v.id, 'coverage')).status).toBe(403);
      } finally {
        await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: ctx.organizationId, key: 'core.billing' } });
        await entitlementService.bust(ctx.organizationId);
      }
    });
  });

  // Audit A1 (docs/audits/2026-10-25-production-readiness: the consultation line, C5-16, the 052 cancel-vs-send edge).
  describe('audit A1', () => {
    const consultationLines = (visitId: string) =>
      prisma.invoiceItem.count({ where: { line_kind: 'consultation', invoice: { encounter_id: visitId, status: { not: 'cancelled' } } } });

    it('the consultation is still billed when the first bill is cancelled and rebuilt while a supplementary invoice stands', async () => {
      const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
      const first = await send(ctx.doctor.token, v.id, 'cash');
      expect(first.status).toBe(201);
      expect((await post(ctx.receptionist.token, `invoices/${first.body.data.invoice.id}/issue`)).status).toBe(200);
      expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Scaling', unit_price: '60.00' })).status).toBe(201);
      const supplementary = await send(ctx.doctor.token, v.id, 'cash');
      expect(supplementary.body.data).toMatchObject({ created: true, supplementary: true });
      expect((await post(ctx.receptionist.token, `invoices/${supplementary.body.data.invoice.id}/issue`)).status).toBe(200);
      // The first bill is cancelled; the consultation now stands on no invoice.
      // FIN-14 (D2): an issued invoice is no longer cancelled through the API - an older cancelled first bill is set directly.
      await prisma.invoice.update({ where: { id: first.body.data.invoice.id }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Issued by mistake' } });
      expect(await consultationLines(v.id)).toBe(0);
      expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Polish', unit_price: '40.00' })).status).toBe(201);
      const rebuilt = await send(ctx.doctor.token, v.id, 'cash');
      expect(rebuilt.status).toBe(201);
      expect(rebuilt.body.data.invoice.items.map((i: Line) => i.line_kind)).toContain('consultation');
      expect(await consultationLines(v.id)).toBe(1);
    });

    it('C5-16: a check-in invoice and a completion draft racing never bill the consultation twice', async () => {
      for (let round = 0; round < 3; round += 1) {
        const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
        await Promise.all([post(ctx.receptionist.token, `appointments/${v.appointmentId}/invoice`), post(ctx.doctor.token, `encounters/${v.id}/complete`)]);
        expect(await consultationLines(v.id)).toBeLessThanOrEqual(1);
      }
    });

    it('052 edge: a visit cancelled while its first bill is being sent keeps no live draft', async () => {
      for (let round = 0; round < 6; round += 1) {
        const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
        const [sent, cancelled] = await Promise.all([send(ctx.doctor.token, v.id, 'cash'), post(ctx.doctor.token, `encounters/${v.id}/cancel`, { reason: 'Patient left' })]);
        expect([201, 409]).toContain(sent.status);
        if (cancelled.status === 200) {
          expect(await prisma.invoice.count({ where: { encounter_id: v.id, status: 'draft' } })).toBe(0);
        }
      }
    });

    it('a reopened visit completed and cancelled at the same moment: no deadlock (no 500) and a consistent end state', async () => {
      for (let round = 0; round < 5; round += 1) {
        const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
        expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
        expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
        const [completed, cancelled] = await Promise.all([post(ctx.doctor.token, `encounters/${v.id}/complete`), post(ctx.doctor.token, `encounters/${v.id}/cancel`, { reason: 'Patient left' })]);
        expect(completed.status).toBeLessThan(500);
        expect(cancelled.status).toBeLessThan(500);
        const visit = await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } });
        if (visit.status === 'cancelled') expect(await prisma.invoice.count({ where: { encounter_id: v.id, status: 'draft' } })).toBe(0);
      }
    });

    it('a waiver pressed while the closed visit draft is being made: no deadlock (no 500) and a consistent end state', async () => {
      for (let round = 0; round < 5; round += 1) {
        const v = await openVisit({ procedures: [{ name: 'Filling', unit_price: '100.00' }] });
        const [closed, waived] = await Promise.all([post(ctx.doctor.token, `encounters/${v.id}/complete`), post(ctx.accountant.token, `encounters/${v.id}/no-charge`, { note: 'Goodwill' })]);
        expect(closed.status).toBeLessThan(500);
        expect(waived.status).toBeLessThan(500);
        const live = await prisma.invoice.count({ where: { encounter_id: v.id, status: { not: 'cancelled' } } });
        const visit = await prisma.encounter.findUniqueOrThrow({ where: { id: v.id } });
        // A waiver and an invoice never both stand for the visit.
        expect(live > 0 && visit.no_charge_reason === 'waived').toBe(false);
      }
    });
  });
});
