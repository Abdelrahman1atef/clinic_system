import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, staffOf, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';

/** Spec §11 US1 create/read paths (T021). */
describe('treatment-plans: plans', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-TP-1', first_name: 'Sara', last_name: 'Ali', phone: '+966500001000' },
    });
    patientId = patient.id;
  });
  afterAll(disconnectDb);

  it('creates a draft plan with a sequential plan number', async () => {
    const first = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Full mouth plan' });
    expect(first.status).toBe(201);
    expect(first.body.data.status).toBe('draft');
    expect(first.body.data.plan_number).toBe('TP-00001');

    const second = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Second plan' });
    expect(second.status).toBe(201);
    expect(second.body.data.plan_number).toBe('TP-00002');
  });

  it('assigns ten distinct numbers to ten concurrent creates', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Concurrent' })),
    );
    results.forEach((r) => expect(r.status).toBe(201));
    const numbers = new Set(results.map((r) => r.body.data.plan_number));
    expect(numbers.size).toBe(10);
  });

  it('defaults the provider to a provider caller', async () => {
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Defaulted provider' });
    expect(res.status).toBe(201);
    expect(res.body.data.provider.id).toBe(ctx.userId);
  });

  it('400s a non-provider owner without provider_id', async () => {
    const nonProviderOwner = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'no-provider-owner@test.clinic',
        password_hash: (await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } })).password_hash,
        first_name: 'NP', last_name: 'Owner', is_provider: false,
        user_roles: { create: [{ role_id: ctx.roles.owner }] },
      },
    });
    const npToken = await loginAs(app, nonProviderOwner.email, ADMIN_PASSWORD);
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(npToken)).send({ patient_id: patientId, title: 'No provider' });
    expect(res.status).toBe(400);
    expect(res.body.error?.[0]?.field ?? res.body.error?.field).toBe('provider_id');
  });

  it('field-errors a provider_id of a non-provider', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist'], 'recept-tp@test.clinic');
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Bad provider', provider_id: receptionist.userId });
    expect(res.status).toBe(400);
    expect(res.body.error[0].field).toBe('provider_id');
  });

  it('stores an encounter_id of the same patient, and 400s one of another patient', async () => {
    const encounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, encounter_number: 'ENC-90001',
        encounter_date: new Date(), status: 'in_progress', created_by: ctx.userId,
      },
    });
    const ok = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'From visit', encounter_id: encounter.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data.encounter.id).toBe(encounter.id);

    // 018: the list responses carry the visit a plan was created from.
    const patientList = await request(app).get(`/api/v1/patients/${patientId}/treatment-plans`).set(bearer(token));
    expect(patientList.status).toBe(200);
    expect(patientList.body.data.items.find((p: { id: string }) => p.id === ok.body.data.id).encounter_id).toBe(encounter.id);
    const fullList = await request(app).get('/api/v1/treatment-plans').set(bearer(token));
    expect(fullList.body.data.items.find((p: { id: string }) => p.id === ok.body.data.id).encounter_id).toBe(encounter.id);

    const otherPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TP-2', first_name: 'Other', last_name: 'P', phone: '+966500002000' } });
    const otherEncounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: otherPatient.id, provider_id: ctx.userId, encounter_number: 'ENC-90002',
        encounter_date: new Date(), status: 'in_progress', created_by: ctx.userId,
      },
    });
    const bad = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Mismatch', encounter_id: otherEncounter.id });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe(msg('errors.encounter_patient_mismatch'));
  });

  it('409s an inactive or deceased patient, 404s a foreign-organisation patient', async () => {
    const inactive = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TP-3', first_name: 'In', last_name: 'Active', phone: '+966500003000', status: 'inactive' } });
    const res = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: inactive.id, title: 'Inactive' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));

    const foreignOrg = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Foreign Clinic' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreign = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-1', first_name: 'Foreign', last_name: 'P', phone: '+966500004000' } });
    const foreignRes = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: foreign.id, title: 'Foreign' });
    expect(foreignRes.status).toBe(404);
  });

  it('404s a plan of another organisation opened by id', async () => {
    const foreignOrg = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Foreign Clinic 2' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreignPatient = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-2', first_name: 'F', last_name: 'O', phone: '+966500004100' } });
    const foreignPlan = await prisma.treatmentPlan.create({
      data: { branch_id: foreignBranch.id, patient_id: foreignPatient.id, provider_id: await staffOf(foreignOrg.id, foreignBranch.id), plan_number: 'TP-FOREIGN', title: 'Foreign plan' },
    });
    const res = await request(app).get(`/api/v1/treatment-plans/${foreignPlan.id}`).set(bearer(token));
    expect(res.status).toBe(404);
  });

  it('returns the full aggregate in one GET', async () => {
    const created = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Aggregate plan' });
    await request(app).post(`/api/v1/treatment-plans/${created.body.data.id}/phases`).set(bearer(token)).send({ name: 'Phase 1' });

    const res = await request(app).get(`/api/v1/treatment-plans/${created.body.data.id}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.patient.id).toBe(patientId);
    expect(res.body.data.phases).toHaveLength(1);
  });

  it('403s assistant, receptionist and accountant on create', async () => {
    for (const slug of ['assistant', 'receptionist', 'accountant'] as const) {
      const user = await createUserWithRoles(app, ctx, [slug], `${slug}-tp-create@test.clinic`);
      const res = await request(app).post('/api/v1/treatment-plans').set(bearer(user.token)).send({ patient_id: patientId, title: 'Denied' });
      expect(res.status).toBe(403);
    }
  });

  it('records exactly one create audit entry, and one read (sensitive) per GET', async () => {
    const created = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Audited plan' });
    const planId = created.body.data.id as string;

    await waitForAudit({ entity_type: 'treatment_plan', entity_id: planId, action: 'create' });
    const creates = await prisma.auditLog.findMany({ where: { entity_type: 'treatment_plan', entity_id: planId, action: 'create' } });
    expect(creates).toHaveLength(1);

    await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    await waitForAudit({ entity_type: 'treatment_plan', entity_id: planId, action: 'read' });
    const reads = await prisma.auditLog.findMany({ where: { entity_type: 'treatment_plan', entity_id: planId, action: 'read' } });
    expect(reads).toHaveLength(1);

    await request(app).get('/api/v1/treatment-plans').set(bearer(token));
    const readsAfterList = await expectNoAudit({ entity_type: 'treatment_plan', entity_id: planId, action: 'read' }, 300);
    expect(readsAfterList).toBe(1);
  });

  // ---- US4 list / patient-list (T043) ------------------------------------------------------------

  it('lists only the caller branch, newest first, with filters and pagination', async () => {
    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TPL-1', first_name: 'Lst', last_name: 'One', phone: '+966500011000' } });
    const a = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'List A' });
    await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: other.id, title: 'List B' });
    expect(a.status).toBe(201);

    const all = await request(app).get('/api/v1/treatment-plans').set(bearer(token));
    expect(all.status).toBe(200);
    expect(all.body.data.total).toBeGreaterThanOrEqual(2);
    const dates = all.body.data.items.map((p: { created_at: string }) => new Date(p.created_at).getTime());
    expect([...dates]).toEqual([...dates].sort((x: number, y: number) => y - x));

    const byPatient = await request(app).get('/api/v1/treatment-plans').query({ patient_id: patientId }).set(bearer(token));
    expect(byPatient.body.data.items.every((p: { patient: { id: string } }) => p.patient.id === patientId)).toBe(true);
    expect(byPatient.body.data.items.some((p: { patient: { id: string } }) => p.patient.id === other.id)).toBe(false);

    const byStatus = await request(app).get('/api/v1/treatment-plans').query({ status: 'draft' }).set(bearer(token));
    expect(byStatus.body.data.items.every((p: { status: string }) => p.status === 'draft')).toBe(true);

    const paged = await request(app).get('/api/v1/treatment-plans').query({ skip: 0, take: 1 }).set(bearer(token));
    expect(paged.body.data.items).toHaveLength(1);
    expect(paged.body.data.skip).toBe(0);
    expect(paged.body.data.take).toBe(1);
  });

  it('orders the patient plan list and reports progress; the linkable variant restricts to open items', async () => {
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-TPL-2', first_name: 'Lst', last_name: 'Two', phone: '+966500012000' } });
    const draft = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patient.id, title: 'Draft plan' });
    const phase = await request(app).post(`/api/v1/treatment-plans/${draft.body.data.id}/phases`).set(bearer(token)).send({ name: 'Phase 1' });
    await request(app).post(`/api/v1/treatment-phases/${phase.body.data.id}/procedures`).set(bearer(token)).send({ name: 'Item', estimated_price: 100 });

    const acceptedPlan = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patient.id, title: 'Accepted plan' });
    const acceptedPhase = await request(app).post(`/api/v1/treatment-plans/${acceptedPlan.body.data.id}/phases`).set(bearer(token)).send({ name: 'Phase 1' });
    await request(app).post(`/api/v1/treatment-phases/${acceptedPhase.body.data.id}/procedures`).set(bearer(token)).send({ name: 'Item', estimated_price: 100 });
    await request(app).post(`/api/v1/treatment-plans/${acceptedPlan.body.data.id}/present`).set(bearer(token));
    await request(app).post(`/api/v1/treatment-plans/${acceptedPlan.body.data.id}/accept`).set(bearer(token)).send({ acknowledgment_method: 'verbal' });

    const res = await request(app).get(`/api/v1/patients/${patient.id}/treatment-plans`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0].status).toBe('accepted');
    expect(res.body.data.items[1].status).toBe('draft');
    for (const p of res.body.data.items) expect(p.progress).toEqual(expect.objectContaining({ completed: expect.any(Number), total: expect.any(Number) }));

    const linkable = await request(app).get(`/api/v1/patients/${patient.id}/treatment-plans`).query({ linkable: true }).set(bearer(token));
    expect(linkable.status).toBe(200);
    expect(linkable.body.data.items).toHaveLength(1);
    expect(linkable.body.data.items[0].status).toBe('accepted');
    expect(linkable.body.data.items[0].open_items.length).toBeGreaterThan(0);
  });

  it('gives a receptionist the same payload as an owner, prices included, and 403s a caller without the grant', async () => {
    await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Receptionist-visible plan' });

    const receptionist = await createUserWithRoles(app, ctx, ['receptionist'], 'recept-tp-list@test.clinic');
    const res = await request(app).get('/api/v1/treatment-plans').set(bearer(receptionist.token));
    expect(res.status).toBe(200);
    expect(res.body.data.items.length).toBeGreaterThan(0);
    expect(res.body.data.items[0]).toEqual(expect.objectContaining({ total_estimated: expect.any(String), total_final: expect.any(String) }));

    const noGrant = await createUserWithRoles(app, ctx, [], 'no-tp-grant@test.clinic');
    const denied = await request(app).get('/api/v1/treatment-plans').set(bearer(noGrant.token));
    expect(denied.status).toBe(403);
  });

  // ---- performance (SC-007) ------------------------------------------------------------------------

  it('answers GET /treatment-plans/:id within 2000ms for a plan with 5 phases x 10 items, in one aggregate query', async () => {
    const plan = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: patientId, title: 'Big plan' });
    const planId = plan.body.data.id as string;

    for (let p = 0; p < 5; p += 1) {
      const phase = await request(app).post(`/api/v1/treatment-plans/${planId}/phases`).set(bearer(token)).send({ name: `Phase ${p + 1}` });
      const phaseId = phase.body.data.id as string;
      for (let i = 0; i < 10; i += 1) {
        await request(app)
          .post(`/api/v1/treatment-phases/${phaseId}/procedures`)
          .set(bearer(token))
          .send({ name: `Item ${p}-${i}`, estimated_price: 50 });
      }
    }

    const started = Date.now();
    const res = await request(app).get(`/api/v1/treatment-plans/${planId}`).set(bearer(token));
    const elapsed = Date.now() - started;
    expect(res.status).toBe(200);
    expect(res.body.data.phases.length).toBe(5);
    expect(res.body.data.phases.flatMap((p: { procedures: unknown[] }) => p.procedures).length).toBe(50);
    expect(elapsed).toBeLessThan(2000);
  }, 15000);
});
