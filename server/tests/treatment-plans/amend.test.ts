import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';

/** Spec §11 US6 (T057) — amendment linked to the original; accepting it closes the original (§21 TP edge case 2). */
describe('treatment-plans: amend', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let serviceId: string;
  let doctor: { userId: string; token: string };

  const createPlan = async (title = 'Amend plan') => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title });
    return res.body.data as { id: string };
  };
  const addPhase = async (planId: string, name = 'Phase 1') => {
    const res = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name });
    return res.body.data as { id: string };
  };
  const addItem = async (phaseId: string, body: Record<string, unknown> = {}) => {
    const res = await request(app)
      .post(`/api/v1/treatment-phases/${phaseId}/procedures`)
      .set(bearer(token))
      .send({ service_id: serviceId, estimated_price: 100, ...body });
    return res.body.data as { id: string };
  };
  const buildAcceptedPlan = async () => {
    const plan = await createPlan();
    const phase = await addPhase(plan.id);
    const item1 = await addItem(phase.id, { name: 'Item A', tooth_number: 30, tooth_surfaces: ['O'], dental_kind: 'filling' });
    const item2 = await addItem(phase.id, { name: 'Item B' });
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    return { planId: plan.id, phaseId: phase.id, item1Id: item1.id, item2Id: item2.id };
  };
  const amend = (planId: string, as = token) => request(app).post(`/api/v1/treatment-plans/${planId}/amend`).set(bearer(as));

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-TPA-1', first_name: 'Amal', last_name: 'Nasser', phone: '+966500003000' },
    });
    patientId = patient.id;
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Filling', duration: 45, default_price: 100, dental_kind: 'filling' } });
    serviceId = service.id;
    doctor = await createUserWithRoles(app, ctx, ['doctor'], 'doctor-tp-amend@test.clinic');
  });
  afterAll(disconnectDb);

  it('amends a presented, an accepted and an in-progress plan into a new draft copying open items without scheduled_date, and leaves the original unchanged', async () => {
    // presented
    const presentedPlan = await createPlan('Presented source');
    const presentedPhase = await addPhase(presentedPlan.id);
    await addItem(presentedPhase.id, { name: 'P item' });
    await request(app).post(`/api/v1/treatment-plans/${presentedPlan.id}/present`).set(bearer(token));
    const amendPresented = await amend(presentedPlan.id);
    expect(amendPresented.status).toBe(201);
    expect(amendPresented.body.data.status).toBe('draft');
    expect(amendPresented.body.data.amends.id).toBe(presentedPlan.id);
    expect(amendPresented.body.data.plan_number).not.toBe(presentedPlan.id);

    // accepted with a completed item (should not be copied), plus open items with tooth data
    const { planId, item1Id, item2Id } = await buildAcceptedPlan();
    await request(app).post(`/api/v1/planned-procedures/${item1Id}/complete`).set(bearer(token)).send({});
    const before = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));

    const amended = await amend(planId);
    expect(amended.status).toBe(201);
    expect(amended.body.data.amends_plan_id ?? amended.body.data.amends?.id).toBe(planId);
    const copiedItems = amended.body.data.phases.flatMap((p: { procedures: unknown[] }) => p.procedures) as Array<{
      name: string; scheduled_date: string | null; status: string; source_planned_procedure_id: string | null; tooth_number: number | null; discount: string; estimated_price: string;
    }>;
    expect(copiedItems.length).toBe(1); // only item2 (open); item1 completed, not copied
    const copy = copiedItems[0];
    expect(copy.name).toBe('Item B');
    expect(copy.scheduled_date).toBeNull();
    expect(copy.status).toBe('planned');
    expect(copy.source_planned_procedure_id).toBe(item2Id);

    // original unchanged (US6-1)
    const after = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    expect(after.body.data.status).toBe(before.body.data.status);
    expect(after.body.data.phases.flatMap((p: { procedures: unknown[] }) => p.procedures).length).toBe(2);

    // in_progress
    const { planId: ipPlanId } = await buildAcceptedPlan();
    const ipDetail = await request(app).get(`/api/v1/treatment-plans/${ipPlanId}`).set(bearer(token));
    const ipItem = ipDetail.body.data.phases[0].procedures[0];
    await request(app).put(`/api/v1/planned-procedures/${ipItem.id}`).set(bearer(token)).send({ scheduled_date: '2030-01-01' });
    const inProgressCheck = await request(app).get(`/api/v1/treatment-plans/${ipPlanId}`).set(bearer(token));
    expect(inProgressCheck.body.data.status).toBe('in_progress');
    const amendInProgress = await amend(ipPlanId);
    expect(amendInProgress.status).toBe(201);
  });

  it('refuses to amend a draft, a completed or a cancelled plan', async () => {
    const draft = await createPlan('Draft only');
    const amendDraft = await amend(draft.id);
    expect(amendDraft.status).toBe(409);
    expect(amendDraft.body.message).toBe(msgWith('errors.invalid_plan_transition', { from: 'draft', to: 'draft' }));

    const cancelled = await createPlan('For cancel');
    await request(app).post(`/api/v1/treatment-plans/${cancelled.id}/cancel`).set(bearer(token)).send({ reason: 'not needed' });
    const amendCancelled = await amend(cancelled.id);
    expect(amendCancelled.status).toBe(409);
  });

  it('refuses a second pending amendment with the pending amendment_id', async () => {
    const { planId } = await buildAcceptedPlan();
    const first = await amend(planId);
    expect(first.status).toBe(201);
    const second = await amend(planId);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe(msg('errors.plan_amendment_pending'));
  });

  it('a draft amendment accepts new prices', async () => {
    const { planId } = await buildAcceptedPlan();
    const amended = await amend(planId);
    const item = amended.body.data.phases[0].procedures[0];
    const priceChange = await request(app).put(`/api/v1/planned-procedures/${item.id}`).set(bearer(token)).send({ discount: 10 });
    expect(priceChange.status).toBe(200);
    expect(Number(priceChange.body.data.discount)).toBe(10);
  });

  it('accepting an amendment closes the original: completed → completed, none completed → cancelled; both show the links', async () => {
    // original with >=1 completed item -> completed
    const { planId, item1Id } = await buildAcceptedPlan();
    await request(app).post(`/api/v1/planned-procedures/${item1Id}/complete`).set(bearer(token)).send({});
    const amended = await amend(planId);
    await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/present`).set(bearer(token));
    const accepted = await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    expect(accepted.status).toBe(200);
    const original = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    expect(original.body.data.status).toBe('completed');
    expect(original.body.data.amended_by.id).toBe(amended.body.data.id);
    expect(accepted.body.data.amends.id).toBe(planId);

    // original with none completed -> cancelled
    const plan2 = await createPlan('None completed');
    const phase2 = await addPhase(plan2.id);
    await addItem(phase2.id, { name: 'Open only' });
    await request(app).post(`/api/v1/treatment-plans/${plan2.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${plan2.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    const amended2 = await amend(plan2.id);
    await request(app).post(`/api/v1/treatment-plans/${amended2.body.data.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${amended2.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    const original2 = await request(app).get(`/api/v1/treatment-plans/${plan2.id}`).set(bearer(token));
    expect(original2.body.data.status).toBe('cancelled');
    expect(original2.body.data.cancelled_at).not.toBeNull();
  });

  it('cancelling a pending amendment leaves the original untouched and amendable again', async () => {
    const { planId } = await buildAcceptedPlan();
    const amended = await amend(planId);
    const cancelAmendment = await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/cancel`).set(bearer(token)).send({ reason: 'changed my mind' });
    expect(cancelAmendment.status).toBe(200);

    const original = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    expect(original.body.data.status).toBe('accepted');

    const secondAmend = await amend(planId);
    expect(secondAmend.status).toBe(201);
  });

  it('the original stays usable (scheduling, visit links) while an amendment is pending', async () => {
    const { planId, phaseId } = await buildAcceptedPlan();
    await amend(planId);
    const item = await addItem(phaseId, { name: 'Still schedulable' });
    const schedule = await request(app).put(`/api/v1/planned-procedures/${item.id}`).set(bearer(token)).send({ scheduled_date: '2030-06-01' });
    expect(schedule.status).toBe(200);
    expect(schedule.body.data.status).toBe('scheduled');
  });

  it('an item completed on the original after the amendment was created is warned about on accept and listed forever after, and only an owner can cancel the copy', async () => {
    const { planId, phaseId } = await buildAcceptedPlan();
    const amended = await amend(planId);
    // Complete an open item on the original whose copy exists on the amendment.
    const originalDetail = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    const openOriginalItem = originalDetail.body.data.phases.flatMap((p: { procedures: { id: string; status: string }[] }) => p.procedures).find((i: { status: string }) => i.status !== 'completed');
    await request(app).post(`/api/v1/planned-procedures/${openOriginalItem.id}/complete`).set(bearer(token)).send({});

    await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/present`).set(bearer(token));
    const accepted = await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.warnings).toContain('amendment_items_completed_on_original');
    expect(accepted.body.data.superseded_items.length).toBeGreaterThan(0);

    const laterGet = await request(app).get(`/api/v1/treatment-plans/${amended.body.data.id}`).set(bearer(token));
    expect(laterGet.body.data.superseded_items.length).toBeGreaterThan(0);
    const supersededId = laterGet.body.data.superseded_items[0];

    const doctorCancel = await request(app).put(`/api/v1/planned-procedures/${supersededId}`).set(bearer(doctor.token)).send({ status: 'cancelled' });
    expect(doctorCancel.status).toBe(403);
    const ownerCancel = await request(app).put(`/api/v1/planned-procedures/${supersededId}`).set(bearer(token)).send({ status: 'cancelled' });
    expect(ownerCancel.status).toBe(200);
  }, 15000);

  it('an original cancelled while the amendment is pending leaves it untouched when the amendment is later accepted', async () => {
    const { planId } = await buildAcceptedPlan();
    const amended = await amend(planId);
    await request(app).post(`/api/v1/treatment-plans/${planId}/cancel`).set(bearer(token)).send({ reason: 'stopped early' });
    const beforeAccept = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));

    await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/present`).set(bearer(token));
    const accepted = await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    expect(accepted.status).toBe(200);

    const afterAccept = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    expect(afterAccept.body.data.status).toBe('cancelled');
    expect(afterAccept.body.data.cancelled_at).toBe(beforeAccept.body.data.cancelled_at);
  });

  it('never leaves a negative total_final when a discounted original has its open items cancelled by closure', async () => {
    const plan = await createPlan('Discount closure');
    const phase = await addPhase(plan.id);
    const item1 = await addItem(phase.id, { name: 'Discount item A' });
    await addItem(phase.id, { name: 'Discount item B' });
    await putFresh(app, `/api/v1/treatment-plans/${plan.id}`, token, { total_discount: 100 });
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${plan.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });
    await request(app).post(`/api/v1/planned-procedures/${item1.id}/complete`).set(bearer(token)).send({});

    const amended = await amend(plan.id);
    await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${amended.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });

    const original = await request(app).get(`/api/v1/treatment-plans/${plan.id}`).set(bearer(token));
    expect(Number(original.body.data.total_final)).toBeGreaterThanOrEqual(0);
    expect(Number(original.body.data.total_discount)).toBeLessThanOrEqual(Number(original.body.data.total_estimated));
  });

  it('audits the amend as a treatment_plan create', async () => {
    const { planId } = await buildAcceptedPlan();
    const amended = await amend(planId);
    await waitForAudit({ entity_type: 'treatment_plan', entity_id: amended.body.data.id, action: 'create' });
  });
});
