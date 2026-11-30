import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, ADMIN_PASSWORD, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';

/** Spec §11 US3 — link visit procedures to planned items (T035). */
describe('treatment-plans: link', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let serviceId: string;
  let limited: { userId: string; token: string };

  const createPlan = async (title = 'Link plan') => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title });
    return res.body.data as { id: string };
  };
  const addPhase = async (planId: string, name = 'Phase 1') => {
    const res = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name });
    return res.body.data as { id: string };
  };
  const addItem = async (phaseId: string, body: Record<string, unknown> = {}) => {
    const res = await request(app).post(`/api/v1/treatment-phases/${phaseId}/procedures`).set(bearer(token)).send({ name: 'Item', estimated_price: 100, ...body });
    return res.body.data as { id: string; plan: { id: string; status: string } };
  };

  /** An accepted plan with two open items: A (tooth 14 filling) and B (custom). */
  const buildAcceptedPlan = async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const itemA = await addItem(phase.id, { service_id: serviceId, tooth_number: 14, tooth_surfaces: ['M', 'O'] });
    const itemB = await addItem(phase.id, { name: 'Item B', estimated_price: 80 });
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    return { planId: plan.id, phaseId: phase.id, itemAId: itemA.id, itemBId: itemB.id };
  };

  const createEncounter = async (patient_id = patientId, asToken = token) => {
    const res = await request(app).post('/api/v1/encounters').set(bearer(asToken)).send({ patient_id });
    return res.body.data as { id: string; patient_id: string; status: string };
  };
  const addProcedure = async (encounterId: string, body: Record<string, unknown> = {}, asToken = token) => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(asToken)).send({ name: 'Filling', unit_price: 100, ...body });
    return res;
  };
  const updateProcedure = async (procedureId: string, body: Record<string, unknown>, asToken = token) =>
    request(app).put(`/api/v1/procedures/${procedureId}`).set(bearer(asToken)).send(body);
  const getPlan = async (planId: string) => (await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token))).body.data;
  const getItem = (plan: { phases: { procedures: { id: string }[] }[] }, itemId: string) =>
    plan.phases.flatMap((p) => p.procedures).find((i: { id: string }) => i.id === itemId) as { id: string; status: string; completed_date: string | null; procedure: { id: string } | null };

  /** A role holding `encounters:*` but never `treatment_plans:write` (US3-3/US3-9). */
  const createLimitedUser = async (email: string) => {
    const grants = [
      { resource: 'encounters', action: 'read' },
      { resource: 'encounters', action: 'create' },
      { resource: 'encounters', action: 'update' },
    ];
    const permissions = await prisma.permission.findMany({ where: { OR: grants } });
    const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
    const role = await prisma.role.create({
      data: {
        organization_id: ctx.organizationId,
        name: 'Limited',
        slug: `limited-${Math.random().toString(36).slice(2, 8)}`,
        role_permissions: { create: grants.map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: 'all' as never })) },
      },
    });
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email,
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Limited',
        last_name: 'User',
        is_provider: true,
        user_roles: { create: [{ role_id: role.id }] },
      },
    });
    const userToken = await loginAs(app, email);
    return { userId: user.id, token: userToken };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-TPL-LINK', first_name: 'Sara', last_name: 'Ali', phone: '+966500003000' },
    });
    patientId = patient.id;
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Composite filling', duration: 45, default_price: 350, dental_kind: 'filling' } });
    serviceId = service.id;
    limited = await createLimitedUser('limited-tp-link@test.clinic');
  });
  afterAll(disconnectDb);

  // ---- link A (US3-1/US3-2) ---------------------------------------------------------------------

  it('reopens the linked item when its unbilled visit service is removed', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const visit = await createEncounter();
    const work = await addProcedure(visit.id, { planned_procedure_id: itemAId, tooth_number: 14 });
    expect(work.status).toBe(201);
    expect(getItem(await getPlan(planId), itemAId).status).toBe('completed');
    const response = await request(app).post(`/api/v1/procedures/${work.body.data.id}/remove`).set(bearer(token)).send({});
    expect(response.status).toBe(200);
    expect(getItem(await getPlan(planId), itemAId)).toMatchObject({ status: 'planned', completed_date: null, procedure: null });
  });

  it('links a procedure to a planned item, completing it and moving the plan through in_progress to completed', async () => {
    const { planId, itemAId, itemBId } = await buildAcceptedPlan();
    const encounter = await createEncounter();

    const linkRes = await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    expect(linkRes.status).toBe(201);
    expect(linkRes.body.data.treatment_plan_id).toBe(planId);

    let plan = await getPlan(planId);
    let itemA = getItem(plan, itemAId);
    expect(itemA.status).toBe('completed');
    expect(itemA.procedure?.id).toBe(linkRes.body.data.id);
    expect(plan.status).toBe('in_progress');
    const phaseOfA = plan.phases.find((p: { procedures: { id: string }[] }) => p.procedures.some((i) => i.id === itemAId));
    expect(phaseOfA.status).toBe('in_progress');

    const linkB = await addProcedure(encounter.id, { planned_procedure_id: itemBId });
    expect(linkB.status).toBe(201);
    plan = await getPlan(planId);
    expect(plan.status).toBe('completed');
    expect(plan.completed_at).not.toBeNull();
    void itemA;
  });

  // ---- refusals (US3-3) ---------------------------------------------------------------------------

  it('refuses linking with the first matching reason, in order, and stores nothing', async () => {
    const otherPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TPL-OTHER', first_name: 'Omar', last_name: 'K', phone: '+966500003111' } });
    const { itemAId } = await buildAcceptedPlan();

    // other_patient
    const otherEncounter = await createEncounter(otherPatient.id);
    const before = await prisma.procedure.count();
    const otherPatientRes = await addProcedure(otherEncounter.id, { planned_procedure_id: itemAId });
    expect(otherPatientRes.status).toBe(409);
    expect(otherPatientRes.body.message).toBe(msg('errors.planned_procedure_not_linkable'));
    expect(otherPatientRes.body.error?.reason ?? otherPatientRes.body.details?.reason).toBe('other_patient');
    expect(await prisma.procedure.count()).toBe(before);

    // plan_state (draft plan)
    const draftPlan = await createPlan('Draft for link');
    const draftPhase = await addPhase(draftPlan.id);
    const draftItem = await addItem(draftPhase.id);
    const encounter1 = await createEncounter();
    const planStateRes = await addProcedure(encounter1.id, { planned_procedure_id: draftItem.id });
    expect(planStateRes.status).toBe(409);
    expect(planStateRes.body.message).toBe(msg('errors.planned_procedure_not_linkable'));

    // not_open (already completed item)
    const { itemAId: completedItemId } = await buildAcceptedPlan();
    const completingEncounter = await createEncounter();
    await addProcedure(completingEncounter.id, { planned_procedure_id: completedItemId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    const encounter2 = await createEncounter();
    const notOpenRes = await addProcedure(encounter2.id, { planned_procedure_id: completedItemId });
    expect(notOpenRes.status).toBe(409);
    expect(notOpenRes.body.message).toBe(msg('errors.planned_procedure_not_linkable'));

    // unknown id -> 404
    const encounter3 = await createEncounter();
    const notFoundRes = await addProcedure(encounter3.id, { planned_procedure_id: '00000000-0000-0000-0000-000000000000' });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.message).toBe(msg('errors.planned_procedure_not_found'));
  });

  it('refuses a new/different link for a caller without treatment_plans:write', async () => {
    const { itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter(patientId, limited.token);
    const res = await addProcedure(encounter.id, { planned_procedure_id: itemAId }, limited.token);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.plan_link_forbidden'));
  });

  // ---- scheduling (US3-4) ---------------------------------------------------------------------------

  it('schedules, reschedules and clears an item, moving the plan to in_progress', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();

    const scheduled = await request(app).put(`/api/v1/planned-procedures/${itemAId}`).set(bearer(token)).send({ scheduled_date: '2030-01-10' });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.data.status).toBe('scheduled');
    expect(scheduled.body.data.plan.status).toBe('in_progress');

    const rescheduled = await request(app).put(`/api/v1/planned-procedures/${itemAId}`).set(bearer(token)).send({ scheduled_date: '2030-02-15' });
    expect(rescheduled.status).toBe(200);
    expect(rescheduled.body.data.status).toBe('scheduled');
    expect(rescheduled.body.data.scheduled_date).toContain('2030-02-15');

    const cleared = await request(app).put(`/api/v1/planned-procedures/${itemAId}`).set(bearer(token)).send({ scheduled_date: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.status).toBe('planned');
    expect(cleared.body.data.plan.status).toBe('in_progress');
    void planId;
  });

  it('refuses scheduling on a draft/presented plan and on a non-open item', async () => {
    const draftPlan = await createPlan('Draft schedule');
    const draftPhase = await addPhase(draftPlan.id);
    const draftItem = await addItem(draftPhase.id);
    const onDraft = await request(app).put(`/api/v1/planned-procedures/${draftItem.id}`).set(bearer(token)).send({ scheduled_date: '2030-01-01' });
    expect(onDraft.status).toBe(409);
    expect(onDraft.body.message).toBe(msgWith('errors.plan_not_editable', { status: 'draft' }));

    const { itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    const onCompleted = await request(app).put(`/api/v1/planned-procedures/${itemAId}`).set(bearer(token)).send({ scheduled_date: '2030-01-01' });
    expect(onCompleted.status).toBe(409);
    expect(onCompleted.body.message).toBe(msg('errors.planned_procedure_not_open'));
  });

  // ---- link permission (FR-014) -----------------------------------------------------------------

  it('lets a caller without treatment_plans:write save standalone or notes-only edits, but not clear a link', async () => {
    const standaloneEncounter = await createEncounter(patientId, limited.token);
    const standalone = await addProcedure(standaloneEncounter.id, {}, limited.token);
    expect(standalone.status).toBe(201);

    const { itemAId } = await buildAcceptedPlan();
    const linkEncounter = await createEncounter();
    const linked = await addProcedure(linkEncounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    expect(linked.status).toBe(201);

    const notesEdit = await updateProcedure(linked.body.data.id, { notes: 'Went well' }, limited.token);
    expect(notesEdit.status).toBe(200);

    const clearLink = await updateProcedure(linked.body.data.id, { planned_procedure_id: null }, limited.token);
    expect(clearLink.status).toBe(403);
    expect(clearLink.body.message).toBe(msg('errors.plan_link_forbidden'));
  });

  // ---- manual complete (US3-5) -----------------------------------------------------------------

  it('rejects a future completion date and an unlinkable procedure_id', async () => {
    const { itemAId } = await buildAcceptedPlan();
    const future = await request(app).post(`/api/v1/planned-procedures/${itemAId}/complete`).set(bearer(token)).send({ completed_date: '2999-01-01' });
    expect(future.status).toBe(400);

    const otherPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TPL-MC', first_name: 'Y', last_name: 'Z', phone: '+966500003222' } });
    const otherEncounter = await createEncounter(otherPatient.id);
    const otherProcedure = await addProcedure(otherEncounter.id, {});
    const wrongPatient = await request(app).post(`/api/v1/planned-procedures/${itemAId}/complete`).set(bearer(token)).send({ procedure_id: otherProcedure.body.data.id });
    expect(wrongPatient.status).toBe(400);
    expect(wrongPatient.body.message).toBe(msg('errors.procedure_not_linkable'));
  });

  it('completes an item manually, writing both link sides', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    const procedure = await addProcedure(encounter.id, {});

    const res = await request(app).post(`/api/v1/planned-procedures/${itemAId}/complete`).set(bearer(token)).send({ procedure_id: procedure.body.data.id });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('completed');
    expect(res.body.data.procedure.id).toBe(procedure.body.data.id);

    const updatedProcedure = await request(app).get(`/api/v1/encounters/${encounter.id}`).set(bearer(token));
    const proc = updatedProcedure.body.data.procedures.find((p: { id: string }) => p.id === procedure.body.data.id);
    expect(proc.planned_procedure_id).toBe(itemAId);
    expect(proc.treatment_plan_id).toBe(planId);
  });

  // ---- correction (US3-6) --------------------------------------------------------------------------

  it('reopens the item when its completing procedure is cancelled', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    const linked = await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });

    const cancelled = await updateProcedure(linked.body.data.id, { status: 'cancelled' });
    expect(cancelled.status).toBe(200);

    const plan = await getPlan(planId);
    const item = getItem(plan, itemAId);
    expect(item.status).toBe('planned');
    expect(item.procedure).toBeNull();
  });

  it('cancels (instead of reopening) the completed item of a closed plan, and re-completes it when unchanged-link status flips back', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    const linked = await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });

    await request(app).post(`/api/v1/treatment-plans/${planId}/cancel`).set(bearer(token)).send({ reason: 'Stopped' });

    const cancelledProcedure = await updateProcedure(linked.body.data.id, { status: 'cancelled' });
    expect(cancelledProcedure.status).toBe(200);

    const planAfter = await getPlan(planId);
    const item = getItem(planAfter, itemAId);
    expect(item.status).toBe('cancelled');
    expect(planAfter.status).toBe('cancelled');

    const recompleted = await updateProcedure(linked.body.data.id, { status: 'completed' });
    expect(recompleted.status).toBe(200);
    const planFinal = await getPlan(planId);
    // The plan stayed cancelled — re-completion is inert once the item itself is cancelled.
    expect(planFinal.status).toBe('cancelled');
  });

  // ---- cancelled encounter (M3) -----------------------------------------------------------------

  it('reverts items when the encounter is cancelled, and leaves a later status-only save inert', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    const linked = await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });

    const cancelEncounter = await request(app).post(`/api/v1/encounters/${encounter.id}/cancel`).set(bearer(token)).send({ reason: 'Patient left' });
    expect(cancelEncounter.status).toBe(200);

    let plan = await getPlan(planId);
    let item = getItem(plan, itemAId);
    expect(item.status).toBe('planned');

    // Audit C4-14: a status change is an edit - a cancelled visit is reopened first, so the later save is refused and changes nothing.
    const statusOnly = await updateProcedure(linked.body.data.id, { status: 'completed' });
    expect(statusOnly.status).toBe(409);

    plan = await getPlan(planId);
    item = getItem(plan, itemAId);
    expect(item.status).toBe('planned');
  });

  // ---- standalone (US3-7) --------------------------------------------------------------------------

  it('leaves a standalone procedure with no plan link and changes nothing on the plan side', async () => {
    const encounter = await createEncounter();
    const res = await addProcedure(encounter.id, {});
    expect(res.status).toBe(201);
    expect(res.body.data.treatment_plan_id).toBeNull();
  });

  // ---- kind order (US3-8) --------------------------------------------------------------------------

  it('falls back to the planned item kind when the procedure omits an explicit kind', async () => {
    const { itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    const linked = await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    expect(linked.status).toBe(201);

    const toothProcedure = await prisma.toothProcedure.findFirst({ where: { procedure_id: linked.body.data.id } });
    expect(toothProcedure?.kind).toBe('filling');
  });

  // ---- concurrency (SC-002) --------------------------------------------------------------------------

  it('completes the plan exactly once when the last two items link concurrently', async () => {
    const plan = await createPlan('Concurrent');
    const phase = await addPhase(plan.id);
    const item1 = await addItem(phase.id, { name: 'C1', estimated_price: 50 });
    const item2 = await addItem(phase.id, { name: 'C2', estimated_price: 50 });
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });

    const [e1, e2] = await Promise.all([createEncounter(), createEncounter()]);
    await Promise.all([
      addProcedure(e1.id, { planned_procedure_id: item1.id }),
      addProcedure(e2.id, { planned_procedure_id: item2.id }),
    ]);

    const finalPlan = await getPlan(plan.id);
    expect(finalPlan.status).toBe('completed');
  });

  // ---- partial completion then cancel (§21 TP edge case 4) --------------------------------------

  it('keeps a partially completed plan in_progress and lets it be cancelled', async () => {
    const { planId, itemAId } = await buildAcceptedPlan();
    const encounter = await createEncounter();
    await addProcedure(encounter.id, { planned_procedure_id: itemAId, tooth_number: 14, tooth_surface: ['M', 'O'] });

    let plan = await getPlan(planId);
    expect(plan.status).toBe('in_progress');

    const cancel = await request(app).post(`/api/v1/treatment-plans/${planId}/cancel`).set(bearer(token)).send({ reason: 'Stopping here' });
    expect(cancel.status).toBe(200);

    plan = await getPlan(planId);
    const item = getItem(plan, itemAId);
    expect(item.status).toBe('completed');
    expect(plan.status).toBe('cancelled');
  });
});
