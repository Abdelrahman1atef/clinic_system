import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';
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

    const foreignOrg = await prisma.organization.create({ data: { name: 'Foreign Clinic' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreign = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-1', first_name: 'Foreign', last_name: 'P', phone: '+966500004000' } });
    const foreignRes = await request(app).post('/api/v1/treatment-plans').set(bearer(token)).send({ patient_id: foreign.id, title: 'Foreign' });
    expect(foreignRes.status).toBe(404);
  });

  it('404s a plan of another organisation opened by id', async () => {
    const foreignOrg = await prisma.organization.create({ data: { name: 'Foreign Clinic 2' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreignPatient = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-2', first_name: 'F', last_name: 'O', phone: '+966500004100' } });
    const foreignPlan = await prisma.treatmentPlan.create({
      data: { branch_id: foreignBranch.id, patient_id: foreignPatient.id, provider_id: ctx.userId, plan_number: 'TP-FOREIGN', title: 'Foreign plan' },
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
});
