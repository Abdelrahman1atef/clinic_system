import type { Prisma } from '@prisma/client';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msgWith } from '../setup/i18n';
import { startVisit, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * #722: the exclusive-group guard is asked by `addItem`, `updateItem` and `createManual`, and never by the visit's own draft.
 * `encounterLines` builds that draft from the visit's completed procedures and reads no group, so a completed visit whose two
 * procedures name IV Sedation and Moderate Sedation (`exclusive_group = 'sedation'`) billed both — on the completion's own
 * draft, and on `POST /encounters/:id/invoice` and `POST /invoices/:id/refresh` after it.
 *
 * Owner decision 2026-12-24 (the dental catalogue's overlaps): two services of one group are one clinical choice, and a visit
 * takes one. The refusal names both services and the way out of it; the completion of the visit is never refused, because a
 * billing rule must not stop a doctor closing a clinical record.
 */
describe('billing: the visit draft takes one service of an exclusive group', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body);

  const service = (name: string, data: Partial<Prisma.ServiceUncheckedCreateInput> = {}) => prisma.service.create({
    data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name, duration: 30, default_price: 100, ...data },
  });

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-EXG-${seq}`, first_name: 'Group', last_name: `Case${seq}`, phone: `+9665000077${String(seq).padStart(2, '0')}` },
    });
  };

  /** A visit of a fresh patient with the procedures recorded through the API, completed (or not) as asked. */
  const visit = async (o: { procedures: Record<string, unknown>[]; complete?: boolean; provider?: { id: string; token: string } } = { procedures: [] }) => {
    const provider = o.provider ?? ctx.doctor;
    const patient = await newPatient();
    const started = await startVisit(app, provider.token, { patient_id: patient.id, chief_complaint: 'Pain' });
    const procedureIds: string[] = [];
    for (const p of o.procedures) {
      const res = await post(provider.token, `encounters/${started.id}/procedures`, p);
      expect(res.status).toBe(201);
      procedureIds.push(res.body.data.id);
    }
    const done = o.complete === false ? null : await post(provider.token, `encounters/${started.id}/complete`);
    return { id: started.id, patientId: patient.id, procedureIds, done };
  };

  const invoicesOf = (encounterId: string) => prisma.invoice.findMany({ where: { encounter_id: encounterId }, include: { items: true } });
  const sedationLines = async (invoiceId: string) => (await prisma.invoiceItem.findMany({ where: { invoice_id: invoiceId }, orderBy: { created_at: 'asc' } }))
    .filter((i) => i.service_id !== null)
    .map((i) => i.description);

  let iv: { id: string };
  let moderate: { id: string };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    // Visits here are doctor walk-ins; payment before the waiting room (039, MVP v1.37 §8 rule 22) is not under test.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: false } });
    iv = await service('IV sedation', { default_price: 2500, exclusive_group: 'sedation' });
    moderate = await service('Moderate sedation', { default_price: 1500, exclusive_group: 'sedation' });
  });
  afterAll(disconnectDb);

  it('refuses the draft of a completed visit whose two procedures name two services of one group, naming both', async () => {
    const v = await visit({
      complete: false,
      procedures: [{ service_id: iv.id }, { service_id: moderate.id }],
    });
    // The completion makes no draft: a billing rule never refuses the closing of a clinical record.
    const completed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.data.invoice_id ?? null).toBeNull();
    expect(await invoicesOf(v.id)).toHaveLength(0);

    // The desk asking for the invoice is where the refusal belongs, and it names both services and the way out.
    const refused = await post(ctx.receptionist.token, `encounters/${v.id}/invoice`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_visit', { first: 'IV sedation', second: 'Moderate sedation' }));
    expect(await invoicesOf(v.id)).toHaveLength(0);
  });

  it('says the same thing to a front-desk account that cannot reopen the visit, and names who can', async () => {
    const v = await visit({ complete: false, procedures: [{ service_id: iv.id }, { service_id: moderate.id }] });
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);

    // The receptionist holds invoices:create and not encounters:update: the refusal has to be actionable for them too.
    const refused = await post(ctx.receptionist.token, `encounters/${v.id}/invoice`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_visit', { first: 'IV sedation', second: 'Moderate sedation' }));
    const reopen = await post(ctx.receptionist.token, `encounters/${v.id}/reopen`, { reason: 'Correcting the sedation procedure' });
    expect(reopen.status).toBe(403);
  });

  it('the way out: reopen, remove one procedure, complete again, and the invoice is made', async () => {
    const v = await visit({ complete: false, procedures: [{ service_id: iv.id }, { service_id: moderate.id }] });
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);

    expect((await post(ctx.doctor.token, `encounters/${v.id}/reopen`, { reason: 'Only one sedation was given' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `procedures/${v.procedureIds[1]}/remove`, {})).status).toBe(200);
    const completed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(completed.status).toBe(200);
    const invoiceId = completed.body.data.invoice_id as string;
    expect(invoiceId).toEqual(expect.any(String));
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation']);
  });

  it('refuses a refresh that would rebuild the draft with both, and leaves the draft as it was', async () => {
    const v = await visit({ procedures: [{ service_id: iv.id }] });
    const invoiceId = v.done?.body.data.invoice_id as string;
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation']);

    // The record gains the second sedation: the draft that already stands for the visit is kept, not rebuilt into both.
    expect((await post(ctx.doctor.token, `encounters/${v.id}/reopen`, { reason: 'Second sedation recorded' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { service_id: moderate.id })).status).toBe(201);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation']);

    const refused = await post(ctx.accountant.token, `invoices/${invoiceId}/refresh`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_visit', { first: 'IV sedation', second: 'Moderate sedation' }));
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation']);
  });

  it('makes no supplementary draft when the work left to bill is both halves of one group', async () => {
    const v = await visit({ procedures: [{ service_id: iv.id }] });
    const first = v.done?.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${first}/issue`)).status).toBe(200);

    expect((await post(ctx.doctor.token, `encounters/${v.id}/reopen`, { reason: 'Second sedation recorded' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { service_id: moderate.id })).status).toBe(201);
    const completed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.data.invoice_id).toBe(first);
    expect(await invoicesOf(v.id)).toHaveLength(1);

    const refused = await post(ctx.receptionist.token, `encounters/${v.id}/invoice`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_visit', { first: 'IV sedation', second: 'Moderate sedation' }));
  });

  it('bills a visit whose other procedure is outside the group, with no refusal', async () => {
    const filling = await service('Filling');
    const v = await visit({ procedures: [{ service_id: iv.id }, { service_id: filling.id }] });
    const invoiceId = v.done?.body.data.invoice_id as string;
    expect(invoiceId).toEqual(expect.any(String));
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation', 'Filling']);
  });

  it('refuses two procedures naming the same service of a group, as one manual add twice would be', async () => {
    const v = await visit({ complete: false, procedures: [{ service_id: iv.id }, { service_id: iv.id }] });
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    const refused = await post(ctx.receptionist.token, `encounters/${v.id}/invoice`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_visit', { first: 'IV sedation', second: 'IV sedation' }));
  });

  /** A presented and accepted plan of a fresh patient, its items given as `{ service, name, price }`. */
  const acceptedPlan = async (items: { service: { id: string }; name: string; price: number }[]) => {
    const patient = await newPatient();
    const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patient.id, title: 'Planned procedures' });
    expect(plan.status).toBe(201);
    const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
    const itemIds: string[] = [];
    for (const item of items) {
      const made = await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: item.service.id, name: item.name, estimated_price: item.price });
      expect(made.status).toBe(201);
      itemIds.push(made.body.data.id as string);
    }
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`)).status).toBe(200);
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    return { planId: plan.body.data.id as string, phaseId: phase.body.data.id as string, itemIds };
  };

  /**
   * #734, owner decision 2026-12-25. A plan invoice is built from the plan's planned procedures, and the rule the manual add on
   * that same draft already asks holds there too: the bill is the same document whichever door the line came through. The
   * refusal names the group and both items, and writes nothing. The plan keeps both items - it is a clinical document, the chair
   * decides between the two sedations, and the owner put the rule at billing rather than at planning, so do not move it to the
   * plan-item write - and the way out is to bill the item the visit used, or to change the plan.
   */
  it('refuses a plan invoice that would bill both halves of one group, naming the group and both items (#734)', async () => {
    const { planId, phaseId, itemIds } = await acceptedPlan([
      { service: iv, name: 'IV sedation item', price: 2500 },
      { service: moderate, name: 'Moderate sedation item', price: 1500 },
    ]);

    const refused = await post(ctx.ownerToken, `treatment-plans/${planId}/invoices`, { scope: 'plan' });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msgWith('billing.service_exclusive_plan', { group: 'sedation', first: 'IV sedation item', second: 'Moderate sedation item' }));
    // Nothing was written, and the plan still carries both items: the refusal is on the bill, not on the clinical plan.
    expect(await prisma.invoice.count({ where: { treatment_plan_id: planId } })).toBe(0);
    expect(await prisma.plannedProcedure.count({ where: { treatment_phase_id: phaseId } })).toBe(2);

    // The way out the message names: bill the one item the visit used.
    const one = await post(ctx.ownerToken, `treatment-plans/${planId}/invoices`, { scope: 'items', planned_procedure_ids: [itemIds[0]] });
    expect(one.status).toBe(201);
    expect(await sedationLines(one.body.data.id)).toEqual(['IV sedation item']);
  });

  /** The legitimate shape: two plan items of different groups are two clinical choices and both are billed. */
  it('bills two plan items from different exclusive groups on one plan invoice (#734)', async () => {
    const whitening = await service('Whitening', { default_price: 900, exclusive_group: 'whitening' });
    const { planId } = await acceptedPlan([
      { service: iv, name: 'IV sedation item', price: 2500 },
      { service: whitening, name: 'Whitening item', price: 900 },
    ]);

    const invoiced = await post(ctx.ownerToken, `treatment-plans/${planId}/invoices`, { scope: 'plan' });
    expect(invoiced.status).toBe(201);
    // Two lines written in one transaction share a `created_at`; compare the set, not an order the tie does not fix.
    expect((await sedationLines(invoiced.body.data.id)).sort()).toEqual(['IV sedation item', 'Whitening item']);
  });

  /**
   * The re-completion branch (#722 review): the draft exists, the record then gains the second half of the group, and the visit is
   * completed again. The draft is kept rather than rebuilt into both — and the completion is a success, so it answers with the
   * draft's fields. Before the fix the branch returned the success shape, redoDraft went on to refresh, the refresh refused, and
   * the hook wrapper swallowed the throw: the visit completed with no `invoice_id` and no `billing_state`, and an error line was
   * written for a scenario the design calls legitimate.
   */
  it('keeps the draft and still answers with its fields when a re-completion would bill both halves', async () => {
    const filling = await service('Filling');
    const v = await visit({ procedures: [{ service_id: iv.id }, { service_id: filling.id }] });
    const invoiceId = v.done?.body.data.invoice_id as string;
    expect(invoiceId).toEqual(expect.any(String));
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation', 'Filling']);

    // The record changes into the group: the filling becomes the other sedation.
    expect((await post(ctx.doctor.token, `encounters/${v.id}/reopen`, { reason: 'The filling was done under sedation' })).status).toBe(200);
    expect((await put(ctx.doctor.token, `procedures/${v.procedureIds[1]}`, { service_id: moderate.id })).status).toBe(200);

    const completed = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.data.invoice_id).toBe(invoiceId);
    expect(completed.body.data.billing_state).toMatchObject({ state: 'invoiced', invoice_id: invoiceId });
    // The draft stands as it was: the refusal belongs to the refresh the desk asks for, not to the completion.
    expect(await sedationLines(invoiceId)).toEqual(['IV sedation', 'Filling']);
  });
 });
