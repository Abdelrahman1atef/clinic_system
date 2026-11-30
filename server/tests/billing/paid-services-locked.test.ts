import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { apiOf, onboard } from '../einvoicing/fixtures';

/**
 * v1.63.8 (MVP §12 rule 44, §21 Billing 32-43): a billed service is locked. A procedure on a line of an issued invoice - paid or not - cannot have its service, tooth,
 * quantity, price or discount changed, nor be cancelled, until a credit note covers the line; the way out is a return request that a holder of Invoices Update approves
 * (the credit note, the decision and, for the whole line, the procedure's cancel are one transaction).
 */
describe('billing: a billed service is locked, and a return request is the way out (§12 rule 44)', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;
  const api = apiOf(app);

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const edit = (token: string, procedureId: string, body: Record<string, unknown>) => request(app).put(`/api/v1/procedures/${procedureId}`).set(bearer(token)).send(body);

  const newPatient = () => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-PSL-${seq}`, first_name: 'Locked', last_name: `Patient${seq}`, phone: `+9665000091${String(seq).padStart(2, '0')}` } });
  };

  /**
   * A completed visit whose procedure (100.00, 115.00 with the organisation's 15 % VAT) is on an issued invoice, then the visit reopened so edits reach the lock and not the
   * visit's own rule. `by` is who provides the visit: the Owner by default, or the Doctor (for the `own` scope of a request).
   */
  const billed = async (opts: { by?: 'owner' | 'doctor'; price?: string; issue?: boolean } = {}) => {
    const patient = await newPatient();
    const token = opts.by === 'doctor' ? ctx.doctor.token : ctx.ownerToken;
    const visit = await startVisit(app, token, { patient_id: patient.id, chief_complaint: 'Pain' });
    const procedure = await post(token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: opts.price ?? '100.00' });
    expect(procedure.status).toBe(201);
    const done = await post(token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    if (opts.issue !== false) expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    expect((await post(ctx.ownerToken, `encounters/${visit.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    return { patientId: patient.id, visitId: visit.id, procedureId: procedure.body.data.id as string, invoiceId };
  };

  const invoiceOf = async (id: string) => (await get(ctx.accountant.token, `invoices/${id}`)).body.data as { invoice_number: string; status: string; credit_notes: { id: string; credit_number: string; procedure_id: string | null; patient_amount: string }[]; patient_balance: string };
  const procedureOf = (id: string) => prisma.procedure.findUniqueOrThrow({ where: { id } });
  const requestReturn = (token: string, procedureId: string, body: Record<string, unknown> = {}) =>
    post(token, `procedures/${procedureId}/return-requests`, { reason: 'Charged by mistake', kind: 'whole', ...body });
  const approve = (id: string, body: Record<string, unknown> = {}, token = ctx.accountant.token) => post(token, `return-requests/${id}/approve`, body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  describe('the lock', () => {
    it('removes a service from a draft, records the actor, and refuses a service on an issued invoice', async () => {
      const draft = await billed({ issue: false });
      const path = `procedures/${draft.procedureId}/remove`;
      expect((await post(assistant.token, path)).status).toBe(403);
      expect((await post(ctx.ownerToken, path)).status).toBe(200);
      expect(await procedureOf(draft.procedureId)).toMatchObject({ status: 'cancelled', removed_at: expect.any(Date) });
      expect((await get(ctx.ownerToken, `encounters/${draft.visitId}/procedures`)).body.data).toEqual([]);
      expect(await prisma.invoiceItem.count({ where: { invoice_id: draft.invoiceId, procedure_id: draft.procedureId } })).toBe(0);
      expect(Number((await invoiceOf(draft.invoiceId)).patient_balance)).toBe(0);
      expect((await waitForAudit({ entity_type: 'procedure', entity_id: draft.procedureId, action: 'delete' }))?.user_id).toBeTruthy();
      expect((await post(ctx.ownerToken, path)).status).toBe(404);

      const issued = await billed();
      const before = await invoiceOf(issued.invoiceId);
      expect((await post(ctx.ownerToken, `procedures/${issued.procedureId}/remove`)).status).toBe(409);
      expect((await procedureOf(issued.procedureId)).removed_at).toBeNull();
      expect(await invoiceOf(issued.invoiceId)).toEqual(before);
    });

    it('refuses a change to the price, the quantity or the tooth, and a cancel, on a billed procedure; notes still save', async () => {
      const b = await billed();
      const number = (await invoiceOf(b.invoiceId)).invoice_number;
      for (const body of [{ unit_price: '120.00' }, { quantity: 2 }, { tooth_number: 8 }, { discount: '5.00' }, { status: 'cancelled' }]) {
        const res = await edit(ctx.ownerToken, b.procedureId, body);
        expect(res.status).toBe(409);
        expect(res.body.message).toContain(number);
      }
      expect((await procedureOf(b.procedureId)).status).toBe('completed');
      expect(String((await procedureOf(b.procedureId)).unit_price)).toBe('100');
      // not on the invoice: still editable; an unchanged value is no change
      expect((await edit(ctx.ownerToken, b.procedureId, { notes: 'Cleaned and filled' })).status).toBe(200);
      expect((await edit(ctx.ownerToken, b.procedureId, { unit_price: '100.00' })).status).toBe(200);
    });

    it('an issued invoice nobody has paid is locked like a paid one; a paid one too', async () => {
      const unpaid = await billed();
      expect(['issued', 'overdue']).toContain((await invoiceOf(unpaid.invoiceId)).status);
      expect((await edit(ctx.ownerToken, unpaid.procedureId, { unit_price: '1.00' })).status).toBe(409);
      const paid = await billed();
      expect((await post(ctx.accountant.token, `invoices/${paid.invoiceId}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
      expect((await invoiceOf(paid.invoiceId)).status).toBe('paid');
      expect((await edit(ctx.ownerToken, paid.procedureId, { status: 'cancelled' })).status).toBe(409);
    });

    it('serializes removal against issue of the same draft', async () => {
      const { invoiceId, procedureId } = await billed({ issue: false });
      const [removed, issued] = await Promise.all([
        post(ctx.ownerToken, `procedures/${procedureId}/remove`),
        post(ctx.accountant.token, `invoices/${invoiceId}/issue`),
      ]);
      expect([removed.status, issued.status].sort()).toEqual([200, 409]);
      const itemCount = await prisma.invoiceItem.count({ where: { invoice_id: invoiceId, procedure_id: procedureId } });
      expect(itemCount).toBe(removed.status === 200 ? 0 : 1);
      expect(!!(await procedureOf(procedureId)).removed_at).toBe(removed.status === 200);
    });

    it('a procedure on no invoice, or only on a draft, is edited and cancelled as before', async () => {
      const draft = await billed({ issue: false });
      expect((await edit(ctx.ownerToken, draft.procedureId, { unit_price: '120.00' })).status).toBe(200);
      expect((await edit(ctx.ownerToken, draft.procedureId, { status: 'cancelled' })).status).toBe(200);
      const patient = await newPatient();
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Pain' });
      const none = await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { name: 'Scaling', unit_price: '50.00' });
      expect((await edit(ctx.ownerToken, none.body.data.id, { quantity: 2 })).status).toBe(200);
    });

    it('the visit billing answer says which services are locked, by which invoice', async () => {
      const b = await billed();
      const res = await get(ctx.ownerToken, `encounters/${b.visitId}/billing`);
      expect(res.status).toBe(200);
      expect(res.body.data.rows[b.procedureId]).toMatchObject({ locked: true, locked_invoice: { id: b.invoiceId }, return_request: null });
    });
  });

  describe('asking for a return', () => {
    it('Owner, Admin, Accountant and Receptionist ask for any visit; the Doctor only for the visits they provide; the Assistant never', async () => {
      const mine = await billed({ by: 'doctor' });
      const another = await billed();
      expect((await requestReturn(assistant.token, mine.procedureId)).status).toBe(403);
      expect((await requestReturn(ctx.otherDoctor.token, mine.procedureId)).status).toBe(403);
      expect((await requestReturn(ctx.doctor.token, another.procedureId)).status).toBe(403);
      expect((await requestReturn(ctx.doctor.token, mine.procedureId)).status).toBe(201);
      expect((await requestReturn(ctx.receptionist.token, another.procedureId)).status).toBe(201);
    });

    it('needs a reason and a kind, a billed procedure, and only one request is open for it', async () => {
      const b = await billed();
      expect((await post(ctx.receptionist.token, `procedures/${b.procedureId}/return-requests`, { kind: 'whole' })).status).toBe(422);
      expect((await post(ctx.receptionist.token, `procedures/${b.procedureId}/return-requests`, { reason: 'Mistake', kind: 'half' })).status).toBe(422);
      const first = await requestReturn(ctx.receptionist.token, b.procedureId);
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ status: 'requested', kind: 'whole', procedure: { id: b.procedureId } });
      expect((await requestReturn(ctx.receptionist.token, b.procedureId)).status).toBe(409);
      // a procedure that is on no issued invoice has nothing to return
      const draft = await billed({ issue: false });
      expect((await requestReturn(ctx.receptionist.token, draft.procedureId)).status).toBe(409);
    });

    it('a part request names amounts of a share, never more than the line has left', async () => {
      const b = await billed();
      expect((await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part' })).status).toBe(422);
      expect((await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part', patient_amount: '115.01' })).status).toBe(422);
      expect((await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part', patient_amount: '40.00' })).status).toBe(201);
    });
  });

  describe('approving a return', () => {
    it('settles a paid return with one linked refund and replays the confirmation (v1.65 rule 49)', async () => {
      const bill = await billed();
      const payment = await post(ctx.accountant.token, `invoices/${bill.invoiceId}/payments`, {
        amount: '115.00', payment_method: 'cash',
      });
      expect(payment.status).toBe(201);
      const asked = await requestReturn(ctx.receptionist.token, bill.procedureId);
      expect(asked.status).toBe(201);
      const confirm = () => approve(asked.body.data.id, {
        disposition: { kind: 'refund', allocations: [{ payment_id: payment.body.data.id, amount: '115.00' }] },
      }).set('Idempotency-Key', 'paid-service-return-01');
      const outcome = await confirm();
      expect(outcome.status).toBe(200);
      expect(outcome.body.data.request.status).toBe('approved');
      expect((await confirm()).body.data).toEqual(outcome.body.data);
      const refunds = await prisma.payment.findMany({ where: { invoice_id: bill.invoiceId, kind: 'refund' } });
      expect(refunds).toMatchObject([{ settlement_id: outcome.body.data.settlement.id, refund_of_payment_id: payment.body.data.id }]);
      expect(await invoiceOf(bill.invoiceId)).toMatchObject({ status: 'refunded', patient_balance: '0.00' });
    });

    it('in full: the credit note and the cancel are one step, the request is approved, and the line is credited', async () => {
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      const res = await approve(asked.body.data.id);
      expect(res.status).toBe(200);
      expect(res.body.data.request).toMatchObject({ status: 'approved', credit_note: { credit_number: expect.stringMatching(/^CN-/) } });
      expect(res.body.data.credit_note).toMatchObject({ procedure_id: b.procedureId, patient_amount: '115.00' });
      expect((await procedureOf(b.procedureId)).status).toBe('cancelled');
      const invoice = await invoiceOf(b.invoiceId);
      expect(invoice.credit_notes).toHaveLength(1);
      expect(invoice.patient_balance).toBe('0.00');
      const stored = await prisma.creditNote.findFirstOrThrow({ where: { invoice_id: b.invoiceId } });
      expect(stored.invoice_item_id).not.toBeNull();
      // nothing is billed any more: a second request has nothing to return
      expect((await requestReturn(ctx.receptionist.token, b.procedureId)).status).toBe(409);
      // the audit trail names the request and its credit note
      const audit = await waitForAudit({ entity_type: 'procedure_return_request', entity_id: asked.body.data.id, action: 'update' });
      expect(audit.description).toContain('procedure_return.approved:');
    });

    it('a part: a note tied to the line, the procedure stays billed and locked; the whole-line note then credits only what is left', async () => {
      const b = await billed();
      const part = await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part', patient_amount: '40.00', reason: 'Price correction' });
      const first = await approve(part.body.data.id);
      expect(first.status).toBe(200);
      expect(first.body.data.credit_note).toMatchObject({ procedure_id: null, patient_amount: '40.00' });
      expect((await procedureOf(b.procedureId)).status).toBe('completed');
      expect((await edit(ctx.ownerToken, b.procedureId, { status: 'cancelled' })).status).toBe(409);
      // another part is bounded by the line's remainder (75.00), not by the invoice's
      expect((await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part', patient_amount: '75.01' })).status).toBe(422);
      const whole = await requestReturn(ctx.receptionist.token, b.procedureId);
      const rest = await approve(whole.body.data.id);
      expect(rest.status).toBe(200);
      expect(rest.body.data.credit_note).toMatchObject({ procedure_id: b.procedureId, patient_amount: '75.00' });
      expect((await procedureOf(b.procedureId)).status).toBe('cancelled');
      const invoice = await invoiceOf(b.invoiceId);
      expect(invoice.credit_notes.map((n) => n.patient_amount).sort()).toEqual(['40.00', '75.00']);
    });

    it('the approver may approve less than asked (a part of a whole-line request), never more than a part request asked', async () => {
      const b = await billed();
      const whole = await requestReturn(ctx.receptionist.token, b.procedureId);
      const less = await approve(whole.body.data.id, { patient_amount: '30.00' });
      expect(less.status).toBe(200);
      expect(less.body.data.credit_note).toMatchObject({ patient_amount: '30.00', procedure_id: null });
      expect((await procedureOf(b.procedureId)).status).toBe('completed');
      const part = await requestReturn(ctx.receptionist.token, b.procedureId, { kind: 'part', patient_amount: '20.00' });
      expect((await approve(part.body.data.id, { patient_amount: '25.00' })).status).toBe(422);
      expect((await approve(part.body.data.id, { patient_amount: '10.00' })).status).toBe(200);
    });

    it('is Invoices Update only: the Receptionist, the Doctor and the Assistant are refused; the Owner may approve', async () => {
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      for (const token of [ctx.receptionist.token, ctx.doctor.token, assistant.token]) expect((await approve(asked.body.data.id, {}, token)).status).toBe(403);
      expect((await approve(asked.body.data.id, {}, ctx.ownerToken)).status).toBe(200);
      expect((await approve(asked.body.data.id)).status).toBe(409); // decided already
    });

    it('a direct credit note for the whole line closes the open request as approved by that note', async () => {
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      const note = await post(ctx.accountant.token, `invoices/${b.invoiceId}/credit-notes`, { reason: 'Credited directly', procedure_id: b.procedureId });
      expect(note.status).toBe(201);
      const after = await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: asked.body.data.id } });
      expect(after).toMatchObject({ status: 'approved', credit_note_id: note.body.data.id });
      // the procedure is unlocked (its line is credited) and may now be cancelled through its own save
      expect((await edit(ctx.ownerToken, b.procedureId, { status: 'cancelled' })).status).toBe(200);
    });

    it('credit and reissue frees the old procedures: the invoice is fully credited, so nothing on it is billed', async () => {
      const b = await billed();
      expect((await edit(ctx.ownerToken, b.procedureId, { unit_price: '120.00' })).status).toBe(409);
      expect((await post(ctx.accountant.token, `invoices/${b.invoiceId}/credit-and-reissue`, { reason: 'Wrong patient share' })).status).toBe(201);
      expect((await edit(ctx.ownerToken, b.procedureId, { unit_price: '120.00' })).status).toBe(200);
    });
  });

  describe('declining and withdrawing', () => {
    it('a decline closes the request with its reason and changes nothing else; the requester or an Owner withdraws', async () => {
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      expect((await post(ctx.accountant.token, `return-requests/${asked.body.data.id}/decline`, {})).status).toBe(422);
      const declined = await post(ctx.accountant.token, `return-requests/${asked.body.data.id}/decline`, { reason: 'The patient agreed to the price' });
      expect(declined.status).toBe(200);
      expect(declined.body.data).toMatchObject({ status: 'declined', decision_reason: 'The patient agreed to the price' });
      expect((await invoiceOf(b.invoiceId)).credit_notes).toHaveLength(0);
      expect((await procedureOf(b.procedureId)).status).toBe('completed');
      // a new request may be made once the first is closed
      const again = await requestReturn(ctx.receptionist.token, b.procedureId);
      expect(again.status).toBe(201);
      expect((await post(ctx.accountant.token, `return-requests/${again.body.data.id}/withdraw`)).status).toBe(403);
      expect((await post(ctx.receptionist.token, `return-requests/${again.body.data.id}/withdraw`)).status).toBe(200);
      const third = await requestReturn(ctx.receptionist.token, b.procedureId);
      expect((await post(ctx.ownerToken, `return-requests/${third.body.data.id}/withdraw`)).status).toBe(200);
    });

    it('the queue lists what waits for an approver, the requester sees their own', async () => {
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      const queue = await get(ctx.accountant.token, 'return-requests');
      expect(queue.status).toBe(200);
      expect(queue.body.data.map((r: { id: string }) => r.id)).toContain(asked.body.data.id);
      expect((await get(ctx.receptionist.token, 'return-requests')).status).toBe(403);
      const mine = await get(ctx.receptionist.token, 'return-requests/mine');
      expect(mine.body.data.map((r: { id: string }) => r.id)).toContain(asked.body.data.id);
      const others = await get(ctx.doctor.token, 'return-requests/mine');
      expect(others.body.data.map((r: { id: string }) => r.id)).not.toContain(asked.body.data.id);
      const row = (await get(ctx.ownerToken, `encounters/${b.visitId}/billing`)).body.data.rows[b.procedureId];
      expect(row.return_request).toMatchObject({ id: asked.body.data.id, status: 'requested' });
    });
  });

  describe('the lock and an issue never run together (§12 rule 44 (e))', () => {
    it('an edit that waits on the invoice lock re-reads it: the invoice issued meanwhile refuses the edit', async () => {
      const b = await billed({ issue: false });
      // the draft is about to be issued by another request: hold its row lock and issue it inside that transaction
      let locked!: () => void;
      let release!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      const issuer = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${b.invoiceId}::uuid FOR UPDATE`;
          locked();
          await gate;
          await tx.invoice.update({ where: { id: b.invoiceId }, data: { status: 'issued', invoice_number: 'INV-RACE-00001', issued_at: new Date(), issued_by: ctx.accountant.id } });
        },
        { timeout: 30000, maxWait: 30000 }
      );
      await lockTaken;
      let settled = false;
      const racing = edit(ctx.ownerToken, b.procedureId, { unit_price: '120.00' }).then((res) => {
        settled = true;
        return res;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(settled).toBe(false); // it is waiting on the invoice's lock
      release();
      await issuer;
      const res = await racing;
      expect(res.status).toBe(409);
      expect(String((await procedureOf(b.procedureId)).unit_price)).toBe('100');
    });
  });

  describe('what the lock also covers (review of the first version)', () => {
    let serviceId: string;
    beforeAll(async () => {
      serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } })).id;
    });

    /** An accepted per-session plan with one item for the patient, made by the Doctor. */
    const acceptedPlan = async (patientId: string) => {
      const made = await post(ctx.doctor.token, 'treatment-plans', { patient_id: patientId, title: 'Crown' });
      const planId = made.body.data.id as string;
      const phase = await post(ctx.doctor.token, `treatment-plans/${planId}/phases`, { name: 'Fit' });
      const item = await post(ctx.doctor.token, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId });
      expect((await post(ctx.doctor.token, `treatment-plans/${planId}/present`)).status).toBe(200);
      expect((await post(ctx.doctor.token, `treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
      return { planId, itemId: item.body.data.id as string };
    };

    it('the name is locked too: it is the description of the invoice line, so a billed service cannot be renamed into other work', async () => {
      const b = await billed();
      const res = await edit(ctx.ownerToken, b.procedureId, { name: 'Teeth whitening' });
      expect(res.status).toBe(409);
      expect((await procedureOf(b.procedureId)).name).toBe('Filling');
      expect((await edit(ctx.ownerToken, b.procedureId, { name: 'Filling' })).status).toBe(200); // the same name is no change
    });

    it('on a plan invoice, unlinking the procedure from its plan item is refused - and so are the cancel and a price change', async () => {
      const patient = await newPatient();
      const plan = await acceptedPlan(patient.id);
      const visit = await startVisit(app, ctx.ownerToken, { patient_id: patient.id, chief_complaint: 'Crown' });
      const crown = await post(ctx.ownerToken, `encounters/${visit.id}/procedures`, { service_id: serviceId, name: 'Crown', unit_price: 350, planned_procedure_id: plan.itemId });
      expect(crown.status).toBe(201);
      const invoice = await post(ctx.receptionist.token, `treatment-plans/${plan.planId}/invoices`, { scope: 'items', planned_procedure_ids: [plan.itemId] });
      expect(invoice.status).toBe(201);
      expect((await post(ctx.accountant.token, `invoices/${invoice.body.data.id}/issue`)).status).toBe(200);
      const id = crown.body.data.id as string;
      expect((await edit(ctx.ownerToken, id, { planned_procedure_id: null })).status).toBe(409);
      expect((await edit(ctx.ownerToken, id, { status: 'cancelled' })).status).toBe(409);
      expect((await edit(ctx.ownerToken, id, { unit_price: '999.00' })).status).toBe(409);
      expect((await procedureOf(id)).planned_procedure_id).toBe(plan.itemId);
    });

    it('a cancelled procedure that still has an uncredited line is not revived; one a return took back is not either - the work is entered again as a new service', async () => {
      const historic = await billed();
      await prisma.procedure.update({ where: { id: historic.procedureId }, data: { status: 'cancelled' } }); // as before the lock existed
      expect((await edit(ctx.ownerToken, historic.procedureId, { status: 'completed' })).status).toBe(409);
      expect((await procedureOf(historic.procedureId)).status).toBe('cancelled');

      const returned = await billed();
      const asked = await requestReturn(ctx.receptionist.token, returned.procedureId);
      expect((await approve(asked.body.data.id)).status).toBe(200);
      expect((await procedureOf(returned.procedureId)).status).toBe('cancelled');
      const revive = await edit(ctx.ownerToken, returned.procedureId, { status: 'completed' });
      expect(revive.status).toBe(409);
      expect((await procedureOf(returned.procedureId)).status).toBe('cancelled');
      // a cancelled procedure that was never billed is revived as before
      const free = await billed({ issue: false });
      expect((await edit(ctx.ownerToken, free.procedureId, { status: 'cancelled' })).status).toBe(200);
      expect((await edit(ctx.ownerToken, free.procedureId, { status: 'completed' })).status).toBe(200);
    });

    it('the writer in the treatment plan is guarded the same way: completing a plan item with a billed procedure of the visit is refused', async () => {
      const b = await billed();
      const plan = await acceptedPlan(b.patientId);
      const res = await post(ctx.doctor.token, `planned-procedures/${plan.itemId}/complete`, { procedure_id: b.procedureId });
      expect(res.status).toBe(409);
      expect((await procedureOf(b.procedureId)).planned_procedure_id).toBeNull();
      // a procedure that is not billed links as before
      const free = await billed({ issue: false });
      const other = await acceptedPlan(free.patientId);
      expect((await post(ctx.doctor.token, `planned-procedures/${other.itemId}/complete`, { procedure_id: free.procedureId })).status).toBe(200);
    });

    it('paginates return requests after restricting the queue to the approver’s branches (065)', async () => {
      const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Other queue branch', code: 'NQ-065' } });
      const clerk = await createUserWithRoles(app, ctx, ['receptionist']);
      const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Queue approver', slug: 'queue_approver' } });
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'update' } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'all' } });
      await prisma.userRole.create({ data: { user_id: clerk.userId, role_id: role.id } });
      const main = await billed();
      const visible = await requestReturn(ctx.receptionist.token, main.procedureId);
      expect(visible.status).toBe(201);
      const other = await billed();
      const hidden = await requestReturn(ctx.receptionist.token, other.procedureId);
      expect(hidden.status).toBe(201);
      await prisma.invoice.update({ where: { id: other.invoiceId }, data: { branch_id: north.id } });
      await prisma.procedureReturnRequest.update({ where: { id: hidden.body.data.id }, data: { created_at: new Date('2099-01-01') } });
      const queue = await get(clerk.token, 'return-requests?take=1');
      expect(queue.status).toBe(200);
      expect(queue.body.data).toEqual([expect.objectContaining({ id: visible.body.data.id })]);
      const older = await billed();
      const earlier = await requestReturn(ctx.receptionist.token, older.procedureId);
      expect(earlier.status).toBe(201);
      await prisma.procedureReturnRequest.update({ where: { id: visible.body.data.id }, data: { created_at: new Date('2000-01-02') } });
      await prisma.procedureReturnRequest.update({ where: { id: earlier.body.data.id }, data: { created_at: new Date('2000-01-01') } });
      const counted = await get(clerk.token, 'return-requests?take=1&with_total=true');
      expect(counted.status).toBe(200);
      expect(counted.body.data).toMatchObject({ total: expect.any(Number), items: [expect.objectContaining({ id: earlier.body.data.id })] });
      const nextPage = await get(clerk.token, 'return-requests?skip=1&take=1&with_total=true');
      expect(nextPage.body.data).toMatchObject({ total: counted.body.data.total, items: [expect.objectContaining({ id: visible.body.data.id })] });
      expect(counted.body.data.total).toBe(await prisma.procedureReturnRequest.count({
        where: { organization_id: ctx.organizationId, status: 'requested', invoice: { branch_id: ctx.branchId } },
      }));
    });

    it('the bell goes to the approvers who work in the branch of the invoice (and those with access to every branch), not to one limited to another', async () => {
      const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT-PSL' } });
      const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'North clerk', slug: 'north_clerk' } });
      const update = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'update' } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: update.id, scope: 'all' } });
      const clerk = await prisma.user.create({
        data: { organization_id: ctx.organizationId, branch_id: north.id, email: 'north-clerk-psl@test.clinic', password_hash: 'x', first_name: 'North', last_name: 'Clerk', user_roles: { create: [{ role_id: role.id }] } },
      });
      const b = await billed();
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      expect(asked.status).toBe(201);
      const notices = (userId: string) => prisma.notification.count({ where: { user_id: userId, title_key: 'notification.procedure_return_requested.title' } });
      expect(await notices(ctx.accountant.id)).toBeGreaterThanOrEqual(1);
      expect(await notices(clerk.id)).toBe(0);
    });
  });

  describe('with e-invoicing (§12 rule 43)', () => {
    it('the certificate gate applies to an approval: nothing changes while it is refused; then the note is a signed credit-note document', async () => {
      await onboard(app, ctx);
      const b = await billed();
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: b.invoiceId } })).einvoice_mode).toBe('phase2');
      const asked = await requestReturn(ctx.receptionist.token, b.procedureId);
      const unit = await prisma.eInvoiceUnit.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'onboarded' } });
      await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: new Date(Date.now() - 86_400_000) } });
      try {
        const refused = await approve(asked.body.data.id);
        expect(refused.status).toBe(409);
        expect(await prisma.procedureReturnRequest.findUniqueOrThrow({ where: { id: asked.body.data.id } })).toMatchObject({ status: 'requested', credit_note_id: null });
        expect((await procedureOf(b.procedureId)).status).toBe('completed');
        expect((await invoiceOf(b.invoiceId)).credit_notes).toHaveLength(0);
      } finally {
        await prisma.eInvoiceUnit.update({ where: { id: unit.id }, data: { certificate_expires_at: unit.certificate_expires_at } });
      }
      const ok = await approve(asked.body.data.id);
      expect(ok.status).toBe(200);
      expect(await prisma.eInvoiceDocument.count({ where: { credit_note_id: ok.body.data.credit_note.id, kind: 'credit_note' } })).toBe(1);
      expect((await procedureOf(b.procedureId)).status).toBe('cancelled');
      expect((await api('get', ctx.ownerToken, `invoices/${b.invoiceId}`)).status).toBe(200);
    });
  });
});
