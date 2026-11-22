import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Line { description: string; unit_price: string; line_kind: string; procedure_id: string | null }
interface InvoiceBody { id: string; status: string; cancellation_reason: string | null; items: Line[] }
interface VisitRow {
  encounter_id: string; encounter_number: string; state: string; reason: string | null; note: string | null; patient: { id: string };
  provider: { id: string }; no_charge_by: { id: string } | null; invoice: { id: string; status: string } | null;
}

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08, owner decision): no empty drafts — a visit completed with nothing to bill gets no
 * invoice and, where it applies, a no-charge reason; re-completion recomputes; *Create invoice* still charges; *Mark no charge*
 * waives with a note; *Visits to invoice* lists what was not invoiced, the no-charge visits and the drafts left unissued.
 */
describe('billing: no-charge visits (rule 27)', () => {
  let ctx: CycleContext;
  let serviceId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, `invoices/${id}`)).body.data as InvoiceBody;
  const encounterRow = (id: string) => prisma.encounter.findUniqueOrThrow({ where: { id } });
  const liveInvoices = (encounterId: string) => prisma.invoice.count({ where: { encounter_id: encounterId, status: { not: 'cancelled' } } });
  const settle = () => new Promise((r) => setTimeout(r, 600));
  const visits = async (token: string, query = '') => {
    const res = await get(token, `billing/visits-to-invoice${query ? `?${query}` : ''}`);
    expect(res.status).toBe(200);
    return res.body.data.items as VisitRow[];
  };

  /** The encounter audit entries that record a no-charge reason change, after the queue settled. */
  const reasonEntries = async (encounterId: string) => {
    await settle();
    const rows = await prisma.auditLog.findMany({ where: { entity_type: 'encounter', entity_id: encounterId }, orderBy: { created_at: 'asc' } });
    return rows.filter((r) => !!(r.changes as Record<string, unknown> | null)?.no_charge_reason);
  };

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-NC-${seq}`, first_name: 'Free', last_name: `Visit${seq}`, phone: `+9665000071${String(seq).padStart(2, '0')}` },
    });
  };

  /** A visit of `otherDoctor` (no fees of their own; clinic defaults 0) with a fixed category and the given procedures. */
  const visit = async (o: { category?: 'new_consultation' | 'follow_up'; procedures?: Record<string, unknown>[]; patientId?: string; complete?: boolean; appointmentId?: string } = {}) => {
    const patientId = o.patientId ?? (await newPatient()).id;
    const started = await startVisit(app, ctx.otherDoctor.token, o.appointmentId ? { appointment_id: o.appointmentId, chief_complaint: 'Check' } : { patient_id: patientId, chief_complaint: 'Check' });
    await prisma.encounter.update({ where: { id: started.id }, data: { visit_category: o.category ?? 'follow_up' } });
    const procedureIds: string[] = [];
    for (const p of o.procedures ?? []) {
      const res = await post(ctx.otherDoctor.token, `encounters/${started.id}/procedures`, p);
      expect(res.status).toBe(201);
      procedureIds.push(res.body.data.id);
    }
    const done = o.complete === false ? null : await post(ctx.otherDoctor.token, `encounters/${started.id}/complete`);
    if (done) expect(done.status).toBe(200);
    return { id: started.id, patientId, procedureIds, done };
  };

  // A visit completed before 065 already has its saved no-charge reason and no invoice.
  const legacyFreeFollowUp = async () => {
    const v = await visit({ category: 'follow_up', complete: false });
    await prisma.encounter.update({ where: { id: v.id }, data: {
      status: 'completed', end_time: new Date(), no_charge_reason: 'free_follow_up',
      no_charge_at: new Date(), no_charge_by: ctx.otherDoctor.id,
    } });
    return v;
  };

  const reopen = async (id: string) => expect((await post(ctx.ownerToken, `encounters/${id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
  const complete = async (id: string) => {
    const res = await post(ctx.otherDoctor.token, `encounters/${id}/complete`);
    expect(res.status).toBe(200);
    return res;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Plan service', duration: 30, default_price: 300 } })).id;
  });
  afterAll(disconnectDb);

  describe('completion with nothing to bill (R1-R2)', () => {
    it('(1) a completed free follow-up gets a zero consultation draft and no no-charge reason', async () => {
      const v = await visit({ category: 'follow_up' });
      const body = v.done?.body.data;
      expect(body).toMatchObject({ status: 'completed', no_charge_reason: null, billing_state: { state: 'invoiced', invoice_status: 'draft' } });
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(1);
      expect(await invoiceOf(body.invoice_id)).toMatchObject({ items: [{ line_kind: 'consultation', unit_price: '0.00' }] });
      expect(await encounterRow(v.id)).toMatchObject({ no_charge_reason: null, no_charge_note: null, no_charge_by: null });
    });

    it('(2) a follow-up with a 300 filling records both lines in one draft', async () => {
      const v = await visit({ category: 'follow_up', procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const id = v.done?.body.data.invoice_id as string;
      expect(id).toEqual(expect.any(String));
      expect(v.done?.body.data).toMatchObject({ no_charge_reason: null, billing_state: { state: 'invoiced', invoice_id: id, invoice_status: 'draft' } });
      expect((await invoiceOf(id)).items.map((i) => [i.line_kind, i.unit_price])).toEqual([['consultation', '0.00'], ['procedure', '300.00']]);
      expect((await encounterRow(v.id)).no_charge_reason).toBeNull();
    });

    it('(2b) a priced line fully discounted is still billable: the draft records the waiver', async () => {
      const v = await visit({ category: 'follow_up', procedures: [{ name: 'Courtesy polish', unit_price: '80.00', discount: '80.00' }] });
      const id = v.done?.body.data.invoice_id as string;
      expect((await invoiceOf(id)).items).toEqual([
        expect.objectContaining({ line_kind: 'consultation', unit_price: '0.00' }),
        expect.objectContaining({ description: 'Courtesy polish', unit_price: '80.00' }),
      ]);
    });

    it('(3) a no-fee new consultation whose only procedure is already on a plan invoice gets no draft and the reason covered_by_plan', async () => {
      const patient = await newPatient();
      const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patient.id, title: 'Crown plan' });
      const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
      const item = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 300 });
      await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
      expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
      const planInvoice = await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' });
      expect(planInvoice.status).toBe(201);

      const v = await visit({ category: 'new_consultation', patientId: patient.id, procedures: [{ name: 'Crown seated', unit_price: '300.00', planned_procedure_id: item.body.data.id }] });
      expect(v.done?.body.data.invoice_id).toBeUndefined();
      expect(v.done?.body.data.billing_state).toEqual({ state: 'no_charge', reason: 'covered_by_plan' });
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
      expect((await encounterRow(v.id)).no_charge_reason).toBe('covered_by_plan');
    });

    it('(4) a new consultation at a fee of 0 without procedures gets no draft and no reason, and is listed as not invoiced', async () => {
      const v = await visit({ category: 'new_consultation' });
      expect(v.done?.body.data.invoice_id).toBeUndefined();
      expect(v.done?.body.data).toMatchObject({ no_charge_reason: null, billing_state: { state: 'not_invoiced', reason: null } });
      expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
      expect((await visits(ctx.accountant.token)).map((r) => r.encounter_id)).toContain(v.id);
      expect((await visits(ctx.accountant.token, 'state=no_charge')).map((r) => r.encounter_id)).not.toContain(v.id);
      // Nothing about it was recorded beyond the completion itself.
      expect(await reasonEntries(v.id)).toHaveLength(0);
    });
  });

  describe('re-completion recomputes (R5)', () => {
    it('(5) a historical no-charge visit reopened, given a procedure and completed again gets its draft; the reason is cleared (audited)', async () => {
      const v = await legacyFreeFollowUp();
      expect((await encounterRow(v.id)).no_charge_reason).toBe('free_follow_up');
      await reopen(v.id);
      expect((await post(ctx.otherDoctor.token, `encounters/${v.id}/procedures`, { name: 'Late filling', unit_price: '120.00' })).status).toBe(201);
      const again = await complete(v.id);
      const id = again.body.data.invoice_id as string;
      expect(id).toEqual(expect.any(String));
      expect(again.body.data).toMatchObject({ no_charge_reason: null, no_charge_by: null, no_charge_at: null, billing_state: { state: 'invoiced' } });
      expect((await invoiceOf(id)).items.map((i) => i.description)).toEqual(['Late filling']);
      expect(await encounterRow(v.id)).toMatchObject({ no_charge_reason: null, no_charge_by: null, no_charge_at: null });

      const entries = await reasonEntries(v.id);
      expect(entries.map((e) => (e.changes as Record<string, { before: unknown; after: unknown }>).no_charge_reason)).toEqual([
        { before: 'free_follow_up', after: null },
      ]);
    });

    it('(6) cancellation of the only procedure keeps a free follow-up draft and cancels a no-fee consultation draft', async () => {
      const followUp = await visit({ category: 'follow_up', procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const draftId = followUp.done?.body.data.invoice_id as string;
      await reopen(followUp.id);
      expect((await put(ctx.otherDoctor.token, `procedures/${followUp.procedureIds[0]}`, { status: 'cancelled' })).status).toBe(200);
      const again = await complete(followUp.id);
      expect(again.body.data.invoice_id).toBe(draftId);
      expect(await invoiceOf(draftId)).toMatchObject({ status: 'draft', items: [{ line_kind: 'consultation', unit_price: '0.00' }] });

      const consult = await visit({ category: 'new_consultation', procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const consultDraft = consult.done?.body.data.invoice_id as string;
      await reopen(consult.id);
      await put(ctx.otherDoctor.token, `procedures/${consult.procedureIds[0]}`, { status: 'cancelled' });
      const consultAgain = await complete(consult.id);
      expect(consultAgain.body.data.billing_state).toEqual({ state: 'not_invoiced', reason: null });
      expect((await invoiceOf(consultDraft)).status).toBe('cancelled');
      expect((await visits(ctx.accountant.token)).map((r) => r.encounter_id)).toContain(consult.id);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: consultDraft } })).invoice_number).toBeNull();
      const cancelEntry = await waitForAudit({ entity_type: 'invoice', entity_id: consultDraft, action: 'update' });
      expect(cancelEntry.changes).toMatchObject({ status: { before: 'draft', after: 'cancelled' }, cancellation_reason: { after: 'invoice.nothing_to_bill' } });
      expect(await prisma.auditLog.count({ where: { entity_type: 'invoice', entity_id: consultDraft, action: 'update' } })).toBe(1);
    });

    it('a draft with a line added by hand is refreshed and kept, never cancelled', async () => {
      const v = await visit({ category: 'follow_up', procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const draftId = v.done?.body.data.invoice_id as string;
      expect((await post(ctx.accountant.token, `invoices/${draftId}/items`, { description: 'Night guard', unit_price: 150 })).status).toBe(201);
      await reopen(v.id);
      await put(ctx.otherDoctor.token, `procedures/${v.procedureIds[0]}`, { status: 'cancelled' });
      const again = await complete(v.id);
      expect(again.body.data.invoice_id).toBe(draftId);
      const draft = await invoiceOf(draftId);
      expect(draft.status).toBe('draft');
      expect(draft.items).toHaveLength(2);
      expect(draft.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ description: 'Night guard', unit_price: '150.00' }),
        expect.objectContaining({ line_kind: 'consultation', unit_price: '0.00' }),
      ]));
    });

    it('an issued invoice is left alone on re-completion', async () => {
      const v = await visit({ category: 'follow_up', procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const id = v.done?.body.data.invoice_id as string;
      expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
      await reopen(v.id);
      await put(ctx.otherDoctor.token, `procedures/${v.procedureIds[0]}`, { status: 'cancelled' });
      const again = await complete(v.id);
      expect(again.body.data.invoice_id).toBe(id);
      expect((await invoiceOf(id)).status).toBe('issued');
    });
  });

  describe('charging anyway and waiving (R6-R7)', () => {
    it('(7) Create invoice charges a no-charge visit (the receptionist); cancelling that invoice brings the visit back to no charge', async () => {
      const v = await legacyFreeFollowUp();
      const created = await post(ctx.receptionist.token, `encounters/${v.id}/invoice`);
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ status: 'draft', items: [] });
      // The invoice wins while it lives; the stored reason stays.
      expect((await encounterRow(v.id)).no_charge_reason).toBe('free_follow_up');
      expect((await visits(ctx.accountant.token, 'state=no_charge')).map((r) => r.encounter_id)).not.toContain(v.id);

      expect((await post(ctx.accountant.token, `invoices/${created.body.data.id}/cancel`, { reason: 'Not charged after all' })).status).toBe(200);
      const back = (await visits(ctx.accountant.token, 'state=no_charge')).find((r) => r.encounter_id === v.id);
      expect(back).toMatchObject({ state: 'no_charge', reason: 'free_follow_up', invoice: null });
    });

    it('(8) Mark no charge: the receptionist and the doctor are refused (403), a note is required (422), the accountant waives (one audit entry)', async () => {
      const v = await visit({ category: 'new_consultation' });
      expect((await post(ctx.receptionist.token, `encounters/${v.id}/no-charge`, { note: 'Family of staff' })).status).toBe(403);
      expect((await post(ctx.otherDoctor.token, `encounters/${v.id}/no-charge`, { note: 'Family of staff' })).status).toBe(403);
      const missing = await post(ctx.accountant.token, `encounters/${v.id}/no-charge`, {});
      expect(missing.status).toBe(422);
      expect(missing.body.error).toEqual([expect.objectContaining({ field: 'note' })]);
      expect((await post(ctx.accountant.token, `encounters/${v.id}/no-charge`, { note: 'ab' })).status).toBe(422);

      const waived = await post(ctx.accountant.token, `encounters/${v.id}/no-charge`, { note: 'Family of staff' });
      expect(waived.status).toBe(200);
      expect(waived.body.message).toBe(msg('messages.visit_no_charge'));
      expect(waived.body.data).toMatchObject({ no_charge_reason: 'waived', no_charge_note: 'Family of staff', no_charge_by: ctx.accountant.id, billing_state: { state: 'no_charge', reason: 'waived' } });
      expect(await encounterRow(v.id)).toMatchObject({ no_charge_reason: 'waived', no_charge_note: 'Family of staff', no_charge_by: ctx.accountant.id });

      const entries = await reasonEntries(v.id);
      expect(entries).toHaveLength(1);
      expect(entries[0].user_id).toBe(ctx.accountant.id);
      expect(entries[0].changes).toMatchObject({ no_charge_reason: { before: null, after: 'waived' }, no_charge_note: { before: null, after: 'Family of staff' } });

      const row = (await visits(ctx.accountant.token, 'state=no_charge&reason=waived')).find((r) => r.encounter_id === v.id);
      expect(row).toMatchObject({ reason: 'waived', note: 'Family of staff', no_charge_by: { id: ctx.accountant.id } });
      expect((await visits(ctx.accountant.token)).map((r) => r.encounter_id)).not.toContain(v.id);
    });

    it('Mark no charge refuses a visit with a live invoice and one not completed (409)', async () => {
      const invoiced = await visit({ procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const res = await post(ctx.accountant.token, `encounters/${invoiced.id}/no-charge`, { note: 'Goodwill' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('invoice.visit_has_invoice'));
      const open = await visit({ complete: false });
      expect((await post(ctx.accountant.token, `encounters/${open.id}/no-charge`, { note: 'Goodwill' })).status).toBe(409);
      expect((await post(ctx.ownerToken, `encounters/${open.id}/no-charge`, { note: 'Goodwill' })).status).toBe(409);
    });

    it('a waiver stays when the visit is completed again with nothing to bill', async () => {
      const v = await visit({ category: 'new_consultation' });
      expect((await post(ctx.accountant.token, `encounters/${v.id}/no-charge`, { note: 'Goodwill' })).status).toBe(200);
      await reopen(v.id);
      const again = await complete(v.id);
      expect(again.body.data).toMatchObject({ no_charge_reason: 'waived', no_charge_note: 'Goodwill', billing_state: { state: 'no_charge', reason: 'waived' } });
    });

    it('(9) a follow-up fee set later never changes a past free follow-up', async () => {
      const v = await legacyFreeFollowUp();
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_follow_up_fee: 50 } });
      try {
        expect((await encounterRow(v.id)).no_charge_reason).toBe('free_follow_up');
        expect((await visits(ctx.accountant.token, 'state=no_charge&reason=free_follow_up')).map((r) => r.encounter_id)).toContain(v.id);
        expect(await prisma.invoice.count({ where: { encounter_id: v.id } })).toBe(0);
        // A follow-up completed now has the fee to bill.
        const charged = await visit({ category: 'follow_up' });
        expect(charged.done?.body.data.invoice_id).toEqual(expect.any(String));
        expect((await invoiceOf(charged.done?.body.data.invoice_id)).items.map((i) => i.unit_price)).toEqual(['50.00']);
      } finally {
        await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_follow_up_fee: 0 } });
      }
    });
  });

  describe('GET /billing/visits-to-invoice (R8)', () => {
    it('leaves out visits completed before billing existed', async () => {
      const v = await visit({ category: 'new_consultation' });
      expect((await visits(ctx.accountant.token)).map((r) => r.encounter_id)).toContain(v.id);
      await prisma.encounter.update({ where: { id: v.id }, data: { end_time: new Date('2020-01-01T10:00:00.000Z') } });
      expect((await visits(ctx.accountant.token)).map((r) => r.encounter_id)).not.toContain(v.id);
    });

    it('lists drafts left unissued for more than two days of the clinic calendar', async () => {
      const old = await visit({ procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const fresh = await visit({ procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      const oldDraft = old.done?.body.data.invoice_id as string;
      await prisma.invoice.update({ where: { id: oldDraft }, data: { created_at: new Date(Date.now() - 4 * 86_400_000) } });
      const rows = await visits(ctx.accountant.token, 'state=stale_draft');
      expect(rows.find((r) => r.encounter_id === old.id)).toMatchObject({ state: 'stale_draft', invoice: { id: oldDraft, status: 'draft' } });
      expect(rows.map((r) => r.encounter_id)).not.toContain(fresh.id);
      // Once issued it is no longer a stale draft.
      expect((await post(ctx.accountant.token, `invoices/${oldDraft}/issue`)).status).toBe(200);
      expect((await visits(ctx.accountant.token, 'state=stale_draft')).map((r) => r.encounter_id)).not.toContain(old.id);
    });

    it('filters by provider and dates; a doctor sees only their own visits', async () => {
      const mine = await visit({ category: 'new_consultation' });
      const doctorPatient = await newPatient();
      const ofDoctor = await startVisit(app, ctx.doctor.token, { patient_id: doctorPatient.id, chief_complaint: 'Check' });
      expect((await post(ctx.doctor.token, `encounters/${ofDoctor.id}/complete`)).status).toBe(200);

      const byOther = await visits(ctx.accountant.token, `provider_id=${ctx.otherDoctor.id}`);
      expect(byOther.map((r) => r.encounter_id)).toContain(mine.id);
      expect(byOther.every((r) => r.provider.id === ctx.otherDoctor.id)).toBe(true);
      expect(await visits(ctx.accountant.token, 'from=2020-01-01&to=2020-01-31')).toEqual([]);

      const own = await visits(ctx.doctor.token, `provider_id=${ctx.otherDoctor.id}`);
      expect(own.map((r) => r.encounter_id)).toContain(ofDoctor.id);
      expect(own.every((r) => r.provider.id === ctx.doctor.id)).toBe(true);
    });

    it('validates its query and refuses an assistant', async () => {
      expect((await get(ctx.accountant.token, 'billing/visits-to-invoice?state=nope')).status).toBe(422);
      expect((await get(ctx.accountant.token, 'billing/visits-to-invoice?reason=nope&state=no_charge')).status).toBe(422);
      const assistant = await createUserWithRoles(app, ctx, ['assistant']);
      expect((await get(assistant.token, 'billing/visits-to-invoice')).status).toBe(403);
    });
  });

  describe('Today board billing_state (R9)', () => {
    const cardOf = async (token: string, appointmentId: string) =>
      ((await get(token, 'appointments/today')).body.data.cards as { appointment: { id: string }; invoice: unknown; billing_state: unknown }[]).find((c) => c.appointment.id === appointmentId);

    it('gives { state, reason } of completed cards to Invoices Read holders, with the covering invoice of a covered visit', async () => {
      const free = await newPatient();
      const appt = await createAppointment(ctx, { status: 'checked_in', patientId: free.id, providerId: ctx.otherDoctor.id, startTime: '13:00' });
      const v = await visit({ category: 'follow_up', appointmentId: appt.id });
      expect(await cardOf(ctx.receptionist.token, appt.id)).toMatchObject({ billing_state: { state: 'invoiced', invoice_id: v.done?.body.data.invoice_id, invoice_status: 'draft' } });

      const charged = await newPatient();
      const apptCharged = await createAppointment(ctx, { status: 'checked_in', patientId: charged.id, providerId: ctx.otherDoctor.id, startTime: '13:30' });
      const c = await visit({ appointmentId: apptCharged.id, procedures: [{ name: 'Filling', unit_price: '300.00' }] });
      expect((await cardOf(ctx.ownerToken, apptCharged.id))?.billing_state).toMatchObject({ state: 'invoiced', invoice_id: c.done?.body.data.invoice_id, invoice_status: 'draft' });

      // A covered visit links to the invoice that bills its work.
      const covered = await newPatient();
      const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: covered.id, title: 'Plan' });
      const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
      const item = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 300 });
      await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
      await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' });
      const planInvoice = await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' });
      const apptCovered = await createAppointment(ctx, { status: 'checked_in', patientId: covered.id, providerId: ctx.otherDoctor.id, startTime: '14:00' });
      await visit({ category: 'new_consultation', appointmentId: apptCovered.id, procedures: [{ name: 'Crown seated', unit_price: '300.00', planned_procedure_id: item.body.data.id }] });
      expect((await cardOf(ctx.ownerToken, apptCovered.id))?.billing_state).toEqual({ state: 'no_charge', reason: 'covered_by_plan', plan_invoice_id: planInvoice.body.data.id });
    });

    it('is null for a caller without Invoices Read (an assistant on their own card)', async () => {
      const assistant = await createUserWithRoles(app, ctx, ['assistant']);
      await prisma.user.update({ where: { id: assistant.userId }, data: { is_provider: true } });
      const patient = await newPatient();
      const appt = await createAppointment(ctx, { status: 'checked_in', patientId: patient.id, providerId: assistant.userId, startTime: '15:00' });
      // The assistant (own scope) sees the cards where they are the provider; their visit is written directly, then completed.
      const encounter = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, appointment_id: appt.id, patient_id: patient.id, provider_id: assistant.userId, encounter_number: `ENC-NC-${appt.id.slice(0, 6)}`,
          encounter_date: appt.date, status: 'completed', end_time: new Date(), visit_category: 'follow_up', no_charge_reason: 'free_follow_up', created_by: ctx.userId,
        },
      });
      await prisma.appointment.update({ where: { id: appt.id }, data: { status: 'completed' } });
      expect((await cardOf(ctx.ownerToken, appt.id))?.billing_state).toEqual({ state: 'no_charge', reason: 'free_follow_up' });
      const own = await cardOf(assistant.token, appt.id);
      expect(own).toBeDefined();
      expect(own?.billing_state).toBeNull();
      expect(await liveInvoices(encounter.id)).toBe(0);
    });
  });
});
